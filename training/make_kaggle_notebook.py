"""Generate the self-contained Kaggle/Colab notebook from the local training code.

    python training/make_kaggle_notebook.py

Writes training/kaggle/aether_gnn_kaggle.ipynb and kernel-metadata.json so the
same model can be reproduced on a free Kaggle GPU:

    kaggle kernels push -p training/kaggle
    kaggle kernels status demonislive/aether-gnn-training
    kaggle kernels output demonislive/aether-gnn-training -p training/kaggle_out
"""
from __future__ import annotations

import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "kaggle")


def md(text):
    return {"cell_type": "markdown", "metadata": {}, "source": text.strip("\n").splitlines(keepends=True)}


def code(text):
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
        "source": text.strip("\n").splitlines(keepends=True),
    }


def writefile(name, source):
    lines = source.strip("\n").splitlines(keepends=True)
    return code("%%writefile " + name + "\n" + "".join(lines))


def main():
    os.makedirs(OUT, exist_ok=True)
    src = {name: open(os.path.join(HERE, name), encoding="utf-8").read() for name in ["download_era5.py", "data.py", "model.py", "train.py", "evaluate_export.py"]}

    cells = [
        md(
            """
# AETHER-GNN — training a GraphCast-inspired neural weather model on ERA5

**What this notebook does**

1. Downloads ~34 years (1989–2023) of 6-hourly ERA5 reanalysis from the public **WeatherBench 2** bucket on Google Cloud Storage — the same benchmark DeepMind used for GraphCast / GenCast evaluation. Grid: 32 × 64 equiangular, six surface variables.
2. Trains **AETHER-GNN** — a compact encoder–processor–decoder network (≈1.8 M parameters) that implements GraphCast's core ideas (multi-scale learned message passing on a spherical mesh, residual updates, autoregressive rollout) at a size that runs in a web browser.
   * Phase 1: one-step (6 h) teacher-forced training with a cosine learning-rate schedule.
   * Phase 2: two-step (12 h) pushforward fine-tuning to reduce rollout drift.
3. Evaluates 72-hour global rollouts on the held-out 2020–2022 period against persistence and climatology.
4. Exports `aether_gnn.onnx` (fp32, ONNX Runtime WebAssembly compatible), a model card with the metrics, and three ERA5 replay cases for the static demo site.

**Runtime:** ~30–45 min on a Kaggle T4 / P100. Enable *GPU* and *Internet* in the notebook settings.
"""
        ),
        code("!pip install -q 'zarr<3' gcsfs numcodecs onnx onnxruntime\nimport torch, os\nprint('torch', torch.__version__, '| cuda', torch.cuda.is_available(), '|', torch.cuda.get_device_name(0) if torch.cuda.is_available() else 'cpu')"),
        md("## 1 · Source files\nEverything below is written verbatim from the repository's `training/` folder."),
        writefile("download_era5.py", src["download_era5.py"]),
        writefile("data.py", src["data.py"]),
        writefile("model.py", src["model.py"]),
        writefile("train.py", src["train.py"]),
        writefile("evaluate_export.py", src["evaluate_export.py"]),
        md("## 2 · Download ERA5 from WeatherBench 2\n~2.4 GB, 24 parallel readers; stored outside the persisted output directory."),
        code("!python download_era5.py --start 1989-01-01 --end 2023-01-11 --out /kaggle/tmp/aether_data"),
        md("## 3 · Train AETHER-GNN\nPhase 1: one-step 6 h objective. Phase 2: two-step pushforward fine-tune from the best phase-1 checkpoint."),
        code(
            "!python train.py --data /kaggle/tmp/aether_data/era5_1989_2023.npz --out runs/aether_gnn \\\n"
            "  --epochs1 24 --epochs2 6 --batch1 96 --batch2 64 --lr 2e-3 --seed 42"
        ),
        md("## 4 · Evaluate on held-out 2020–2022, export ONNX, model card & replay cases\nRollouts are verified against ERA5 every 6 h, weighted by cos(latitude)."),
        code("!python evaluate_export.py --data /kaggle/tmp/aether_data/era5_1989_2023.npz --ckpt runs/aether_gnn/final.pt"),
        md("## 5 · Results"),
        code(
            "import json\n"
            "card = json.load(open('public/models/model_card.json'))\n"
            "print(card['name'], card['version'], '| params', card['params'], '| onnx MB', round(card['onnx_bytes']/1e6, 2))\n"
            "for v in ['t2m', 'tp6']:\n"
            "    e = card['metrics']['rmse'][v]\n"
            "    print(f\"\\n{v} RMSE ({e['unit']})  —  AETHER-GNN / persistence / climatology\")\n"
            "    for lead in ['6', '24', '48', '72']:\n"
            "        a, p, c = e[lead]\n"
            "        print(f'  +{lead:>2}h  {a:6.2f}  {p:6.2f}  {c:6.2f}')\n"
            "print('\\nartefacts:')\n"
            "for root, _, files in os.walk('public'):\n"
            "    for f in sorted(files):\n"
            "        p = os.path.join(root, f); print(f'  {p}  {os.path.getsize(p)/1e3:.0f} KB')\n"
        ),
        md(
            """
## 6 · Using the exported artefacts

* `public/models/aether_gnn.onnx` — copy into the site's `public/models/` folder. The browser runs it with ONNX Runtime WebAssembly inside a Web Worker, rolling the state forward twelve 6-hour steps from the latest analysis snapshot (`public/data/ic_latest.json`, refreshed by a GitHub Action) or from a bundled ERA5 replay case.
* `public/data/replay_*.json` — 2022 case studies with initial state **and** verifying ERA5 analysis so the site can show live verification at any hovered point.

AETHER-GNN is an independent, lightweight reimplementation *inspired by* DeepMind's GraphCast. It is not DeepMind's model and is not affiliated with or endorsed by Google DeepMind.
"""
        ),
    ]

    nb = {
        "cells": cells,
        "metadata": {
            "kernelspec": {"display_name": "Python 3", "language": "python", "name": "python3"},
            "language_info": {"name": "python", "version": "3.11"},
            "kaggle": {"accelerator": "gpu", "dataSources": [], "isGpuEnabled": True, "isInternetEnabled": True},
        },
        "nbformat": 4,
        "nbformat_minor": 5,
    }
    with open(os.path.join(OUT, "aether_gnn_kaggle.ipynb"), "w", encoding="utf-8") as f:
        json.dump(nb, f, ensure_ascii=False)
    meta = {
        "id": "demonislive/aether-gnn-training",
        "title": "AETHER-GNN training",
        "code_file": "aether_gnn_kaggle.ipynb",
        "language": "python",
        "kernel_type": "notebook",
        "is_private": True,
        "enable_gpu": True,
        "enable_internet": True,
        "dataset_sources": [],
        "competition_sources": [],
        "kernel_sources": [],
        "model_sources": [],
    }
    with open(os.path.join(OUT, "kernel-metadata.json"), "w", encoding="utf-8") as f:
        json.dump(meta, f, indent=1)
    print("wrote", OUT, f"({len(cells)} cells)")


if __name__ == "__main__":
    main()
