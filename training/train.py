"""Train AETHER-GNN on ERA5 reanalysis (WeatherBench 2, 6-hourly, 32x64).

Two phases:
  1. one-step teacher-forced training (6 h)
  2. pushforward fine-tuning with a 2-step (12 h) rollout loss, which reduces
     compounding error when the model is rolled out to 72 h.

Run:
  python training/train.py --epochs1 26 --epochs2 8 --batch1 48 --batch2 32
"""
from __future__ import annotations

import argparse
import copy
import json
import math
import os
import time

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from data import (HERE, SPLITS, VARS, cond_batch, default_path, lat_weights, load, norm_stats, split_indices, static_planes)
from model import AetherGNN

# variance-scaled MSE weights (higher weight on precipitation to push rain skill)
VAR_W = torch.tensor([1.0, 1.0, 0.8, 0.8, 0.7, 2.0])


def parse():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default=default_path())
    ap.add_argument("--out", default=os.path.join(HERE, "runs", "aether_gnn"))
    ap.add_argument("--epochs1", type=int, default=26)
    ap.add_argument("--epochs2", type=int, default=8)
    ap.add_argument("--batch1", type=int, default=48)
    ap.add_argument("--batch2", type=int, default=32)
    ap.add_argument("--lr", type=float, default=1.6e-3)
    ap.add_argument("--wd", type=float, default=1e-4)
    ap.add_argument("--ema", type=float, default=0.999)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--c0", type=int, default=64)
    ap.add_argument("--c1", type=int, default=96)
    ap.add_argument("--c2", type=int, default=128)
    ap.add_argument("--limit-steps", type=int, default=0, help="smoke test: cap steps per epoch")
    ap.add_argument("--resume", default="", help="checkpoint to resume weights from (phase 2)")
    return ap.parse_args()


def main():
    args = parse()
    os.makedirs(args.out, exist_ok=True)
    torch.manual_seed(args.seed)
    np.random.seed(args.seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    print(f"device={device} torch={torch.__version__}", flush=True)
    if device.type == "cuda":
        print("gpu:", torch.cuda.get_device_name(0), flush=True)

    nz = load(args.data)
    time_arr = nz["time"]
    fields_phys = nz["fields"]  # [T,6,32,64] float32
    lat = nz["lat"]
    tr_a, tr_b = split_indices(time_arr, *SPLITS["train"])
    va_a, va_b = split_indices(time_arr, *SPLITS["val"])
    te_a, te_b = split_indices(time_arr, *SPLITS["test"])
    print(f"train [{tr_a}:{tr_b}] ({tr_b-tr_a})  val [{va_a}:{va_b}] ({va_b-va_a})  test [{te_a}:{te_b}] ({te_b-te_a})", flush=True)

    mean, std = norm_stats(fields_phys, tr_a, tr_b)
    print("mean", mean.tolist(), "\nstd ", std.tolist(), flush=True)

    # normalised copy in RAM (drop the physical copy afterwards)
    fields = ((fields_phys - mean[None, :, None, None]) / std[None, :, None, None]).astype(np.float32)
    del fields_phys, nz
    fields_t = torch.from_numpy(fields)  # CPU tensor, zero-copy view
    static6 = static_planes(load_static(args.data))
    wlat = torch.from_numpy(lat_weights(lat)).view(1, 1, -1, 1).to(device)
    var_w = VAR_W.view(1, 6).to(device)
    time_t = torch.from_numpy(time_arr.astype(np.int64))

    model = AetherGNN(c0=args.c0, c1=args.c1, c2=args.c2).to(device)
    n_params = sum(p.numel() for p in model.parameters())
    print(f"params: {n_params/1e6:.2f}M", flush=True)

    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=args.wd, betas=(0.9, 0.95))
    ema = {k: v.detach().clone().float() for k, v in model.state_dict().items()}

    def ema_update(decay):
        with torch.no_grad():
            for k, v in model.state_dict().items():
                if v.is_floating_point():
                    ema[k].mul_(decay).add_(v.detach().float(), alpha=1 - decay)
                else:
                    ema[k].copy_(v)

    def batch_at(idx_t):
        """Gather normalised inputs / targets and cond for input times idx_t."""
        idx_t = np.asarray(idx_t, dtype=np.int64)
        xb = fields_t[idx_t].to(device, non_blocking=True)
        yb = fields_t[idx_t + 1].to(device, non_blocking=True)
        cb = torch.from_numpy(cond_batch(static6, time_arr[idx_t].astype(np.int64))).to(device)
        return xb, yb, cb

    def loss_fn(pred, target):
        mse = ((pred - target) ** 2 * wlat).mean(dim=(2, 3))  # [B,6]
        return (mse * var_w).sum(dim=1).mean()

    val_idx = np.arange(va_a, va_b - 1, max(1, (va_b - va_a - 1) // 384))[:384]

    @torch.no_grad()
    def validate(use_ema=True):
        m = model
        backup = None
        if use_ema:
            backup = {k: v.detach().clone() for k, v in model.state_dict().items()}
            model.load_state_dict({k: v.to(device) for k, v in ema.items()})
        model.eval()
        tot = 0.0
        bs = 48
        for s in range(0, len(val_idx), bs):
            ii = val_idx[s : s + bs]
            xb, yb, cb = batch_at(ii)
            tot += float(loss_fn(model(xb, cb), yb)) * len(ii)
        model.train()
        if backup is not None:
            model.load_state_dict(backup)
        return tot / len(val_idx)

    def lr_at(step, total, warmup, peak, floor_frac=0.02):
        if step < warmup:
            return peak * (step + 1) / warmup
        p = (step - warmup) / max(1, total - warmup)
        return peak * (floor_frac + (1 - floor_frac) * 0.5 * (1 + math.cos(math.pi * min(1.0, p))))

    def save_ckpt(path, extra=None):
        ck = {
            "model": model.state_dict(),
            "ema": ema,
            "mean": mean.tolist(),
            "std": std.tolist(),
            "cfg": model.cfg,
            "args": vars(args),
            "extra": extra or {},
        }
        torch.save(ck, path)

    # ── resume for phase 2 ────────────────────────────────────────────────
    if args.resume and os.path.exists(args.resume):
        ck = torch.load(args.resume, map_location=device, weights_only=False)
        model.load_state_dict(ck["model"])
        if "ema" in ck:
            ema = {k: v.clone().float() for k, v in ck["ema"].items()}
        print("resumed from", args.resume, flush=True)

    best_val = float("inf")
    log = []
    t_start = time.time()

    # ════════════════ Phase 1 - one-step ════════════════
    n_train1 = tr_b - tr_a - 1
    steps_per_epoch1 = min(args.limit_steps or 10**9, n_train1 // args.batch1)
    total1 = steps_per_epoch1 * args.epochs1
    warmup = min(400, total1 // 10)
    step = 0
    print(f"PHASE 1: {args.epochs1} epochs x {steps_per_epoch1} steps (batch {args.batch1})", flush=True)

    for ep in range(args.epochs1):
        model.train()
        ep_loss = 0.0
        t0 = time.time()
        perm = np.random.permutation(n_train1) + tr_a
        for s in range(steps_per_epoch1):
            lr = lr_at(step, total1, warmup, args.lr)
            for g in opt.param_groups:
                g["lr"] = lr
            ii = perm[s * args.batch1 : (s + 1) * args.batch1]
            xb, yb, cb = batch_at(ii)
            pred = model(xb, cb)
            loss = loss_fn(pred, yb)
            opt.zero_grad(set_to_none=True)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            opt.step()
            decay = args.ema if step > warmup else 0.9
            ema_update(decay)
            ep_loss += float(loss)
            step += 1
        train_loss = ep_loss / steps_per_epoch1
        vloss = validate(True)
        dt = time.time() - t0
        el = time.time() - t_start
        rec = {"phase": 1, "epoch": ep + 1, "train": round(train_loss, 5), "val": round(vloss, 5), "lr": round(lr, 6), "sec": round(dt, 1)}
        log.append(rec)
        print(f"[P1 {ep+1:02d}/{args.epochs1}] train={train_loss:.4f} val(ema)={vloss:.4f} lr={lr:.2e} {dt:.0f}s (elapsed {el/60:.1f}m)", flush=True)
        if vloss < best_val:
            best_val = vloss
            save_ckpt(os.path.join(args.out, "best_p1.pt"), {"epoch": ep + 1, "val": vloss})
            print(f"   -> new best (val {vloss:.4f}) saved best_p1.pt", flush=True)
        save_ckpt(os.path.join(args.out, "last.pt"), {"phase": 1, "epoch": ep + 1})
        with open(os.path.join(args.out, "log.json"), "w") as f:
            json.dump({"args": vars(args), "params": n_params, "mean": mean.tolist(), "std": std.tolist(), "log": log}, f, indent=1)

    # ════════════════ Phase 2 - two-step pushforward ════════════════
    if args.epochs2 > 0 and not args.limit_steps:
        ck = torch.load(os.path.join(args.out, "best_p1.pt"), map_location=device, weights_only=False)
        model.load_state_dict(ck["model"])
        ema = {k: v.to(device).float() for k, v in ck["ema"].items()}
        print(f"PHASE 2: starting from best_p1 (val {ck.get('extra', {}).get('val')})", flush=True)

        n_train2 = tr_b - tr_a - 2
        steps_per_epoch2 = n_train2 // args.batch2
        total2 = steps_per_epoch2 * args.epochs2
        peak2 = args.lr * 0.15
        warmup2 = min(100, total2 // 10)
        step2 = 0
        best_val2 = float("inf")
        print(f"PHASE 2: {args.epochs2} epochs x {steps_per_epoch2} steps (batch {args.batch2}, lr {peak2:.1e})", flush=True)

        for ep in range(args.epochs2):
            model.train()
            ep_loss = 0.0
            t0 = time.time()
            perm = np.random.permutation(n_train2) + tr_a
            for s in range(steps_per_epoch2):
                lr = lr_at(step2, total2, warmup2, peak2)
                for g in opt.param_groups:
                    g["lr"] = lr
                ii = perm[s * args.batch2 : (s + 1) * args.batch2]
                xb, yb, cb = batch_at(ii)
                # second step inputs/targets: time +1 step, target t+2
                cb2 = torch.from_numpy(cond_batch(static6, time_arr[ii + 1].astype(np.int64))).to(device)
                yb2 = fields_t[ii + 2].to(device, non_blocking=True)
                p1 = model(xb, cb)
                p2 = model(p1, cb2)
                loss = loss_fn(p1, yb) + 1.5 * loss_fn(p2, yb2)
                opt.zero_grad(set_to_none=True)
                loss.backward()
                torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
                opt.step()
                ema_update(args.ema)
                ep_loss += float(loss)
                step2 += 1
            train_loss = ep_loss / steps_per_epoch2
            vloss = validate(True)
            dt = time.time() - t0
            el = time.time() - t_start
            rec = {"phase": 2, "epoch": ep + 1, "train": round(train_loss, 5), "val": round(vloss, 5), "lr": round(lr, 6), "sec": round(dt, 1)}
            log.append(rec)
            print(f"[P2 {ep+1:02d}/{args.epochs2}] train={train_loss:.4f} val(ema)={vloss:.4f} lr={lr:.2e} {dt:.0f}s (elapsed {el/60:.1f}m)", flush=True)
            if vloss < best_val2:
                best_val2 = vloss
                save_ckpt(os.path.join(args.out, "best_p2.pt"), {"epoch": ep + 1, "val": vloss, "val_p1_best": best_val})
                print(f"   -> new phase-2 best (val {vloss:.4f}) saved best_p2.pt", flush=True)
            save_ckpt(os.path.join(args.out, "last.pt"), {"phase": 2, "epoch": ep + 1})
            with open(os.path.join(args.out, "log.json"), "w") as f:
                json.dump({"args": vars(args), "params": n_params, "mean": mean.tolist(), "std": std.tolist(), "log": log}, f, indent=1)

    # ── final save: prefer phase-2 best, else phase-1 best ──
    best2 = os.path.join(args.out, "best_p2.pt")
    final_src = best2 if (args.epochs2 > 0 and os.path.exists(best2)) else os.path.join(args.out, "best_p1.pt")
    ck = torch.load(final_src, map_location="cpu", weights_only=False)
    final = {
        "ema": ck["ema"],
        "cfg": ck["cfg"],
        "mean": ck.get("mean", mean.tolist()),
        "std": ck.get("std", std.tolist()),
        "extra": ck.get("extra", {}),
        "source": os.path.basename(final_src),
    }
    torch.save(final, os.path.join(args.out, "final.pt"))
    print(f"done in {(time.time()-t_start)/60:.1f} min | final from {os.path.basename(final_src)} | best val {ck.get('extra', {}).get('val')}", flush=True)


def load_static(path):
    """The static fields live alongside `fields` in the npz; load lazily."""
    z = np.load(path, mmap_mode="r")
    return {"lat": z["lat"], "lon": z["lon"], "static": z["static"]}


if __name__ == "__main__":
    main()
