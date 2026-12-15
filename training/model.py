"""AETHER-GNN — a compact GraphCast-inspired encoder–processor–decoder network
for global 6-hourly weather prediction on a 32×64 equiangular grid.

Design notes
------------
* GraphCast operates on an icosahedral multi-mesh with learned message passing.
  AETHER-GNN keeps the same idea — encode nodes, process at several spatial
  scales, decode back — on a latitude–longitude grid where every "node" is a
  grid cell. Convolutions act as learned neighbourhood message passing with
  circular longitude padding (the mesh wraps around the planet).
* The processor runs at three resolutions (32×64 → 16×32 → 8×16), giving the
  model both local advection and near-global receptive fields with a small
  parameter budget.
* The model predicts a residual on the normalised state: x_{t+6h} = x_t + f(x_t, c_t).
* ONNX-friendly: only Conv, Concat, Slice, GroupNorm, GELU, Add, Mul, Resize.
"""
from __future__ import annotations

import torch
import torch.nn as nn
import torch.nn.functional as F

ROWS, COLS = 32, 64
VARS = ["t2m", "msl", "u10", "v10", "tcwv", "tp6"]


class CircConv(nn.Module):
    """3×3 / 1×1 convolution with circular longitude and replicated latitude padding."""

    def __init__(self, cin: int, cout: int, k: int = 3, stride: int = 1):
        super().__init__()
        self.pad = k // 2
        self.conv = nn.Conv2d(cin, cout, k, stride=stride, padding=0)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        p = self.pad
        if p > 0:
            # longitude wraps around the globe
            x = torch.cat([x[..., -p:], x, x[..., :p]], dim=-1)
            # latitude: replicate the polar rows
            top = x[:, :, :1, :].expand(-1, -1, p, -1)
            bot = x[:, :, -1:, :].expand(-1, -1, p, -1)
            x = torch.cat([top, x, bot], dim=2)
        return self.conv(x)


class ResBlock(nn.Module):
    def __init__(self, c: int, groups: int = 8):
        super().__init__()
        self.n1 = nn.GroupNorm(groups, c)
        self.c1 = CircConv(c, c)
        self.n2 = nn.GroupNorm(groups, c)
        self.c2 = CircConv(c, c)
        self.act = nn.GELU()

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        h = self.c1(self.act(self.n1(x)))
        h = self.c2(self.act(self.n2(h)))
        return x + h


class AetherGNN(nn.Module):
    def __init__(self, c0: int = 64, c1: int = 96, c2: int = 128, n_in: int = 6, n_cond: int = 10, n_out: int = 6):
        super().__init__()
        self.cfg = dict(c0=c0, c1=c1, c2=c2, n_in=n_in, n_cond=n_cond, n_out=n_out)
        self.stem = CircConv(n_in + n_cond, c0)
        self.act = nn.GELU()

        # encoder at 32×64
        self.enc1 = nn.Sequential(ResBlock(c0), ResBlock(c0))
        # downsample → 16×32
        self.down1 = CircConv(c0, c1, stride=2)
        self.enc2 = nn.Sequential(ResBlock(c1), ResBlock(c1))
        # downsample → 8×16
        self.down2 = CircConv(c1, c2, stride=2)
        # processor at 8×16 (largest receptive field)
        self.proc = nn.Sequential(ResBlock(c2), ResBlock(c2), ResBlock(c2))

        # decoder → 16×32
        self.up1 = CircConv(c2 + c1, c1, k=1)
        self.dec1 = ResBlock(c1)
        # decoder → 32×64
        self.up2 = CircConv(c1 + c0, c0, k=1)
        self.dec2 = ResBlock(c0)

        self.head_norm = nn.GroupNorm(8, c0)
        self.head = CircConv(c0, n_out, k=1)

        self.register_buffer("state_mean", torch.zeros(n_in))
        self.register_buffer("state_std", torch.ones(n_in))

    def forward(self, state: torch.Tensor, cond: torch.Tensor) -> torch.Tensor:
        """state: [B, n_in, 32, 64] normalised · cond: [B, n_cond, 32, 64] → next normalised state."""
        x = torch.cat([state, cond], dim=1)
        h = self.act(self.stem(x))
        e1 = self.enc1(h)                      # 32×64, c0
        d1 = self.act(self.down1(e1))          # 16×32, c1
        e2 = self.enc2(d1)                     # 16×32, c1
        d2 = self.act(self.down2(e2))          # 8×16,  c2
        p = self.proc(d2)                      # 8×16,  c2

        u1 = F.interpolate(p, size=(ROWS // 2, COLS // 2), mode="nearest")
        u1 = torch.cat([u1, e2], dim=1)
        u1 = self.dec1(self.act(self.up1(u1)))  # 16×32, c1

        u2 = F.interpolate(u1, size=(ROWS, COLS), mode="nearest")
        u2 = torch.cat([u2, e1], dim=1)
        u2 = self.dec2(self.act(self.up2(u2)))  # 32×64, c0

        delta = self.head(self.act(self.head_norm(u2)))
        return state + delta
