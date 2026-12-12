"""Train ISIBUKO's parser or a fitting module.

    python -m isibuko_ml.train --config configs/cpu_smoke.yaml --task parse
    python -m isibuko_ml.train --config configs/cpu_smoke.yaml --task clothes
    python -m isibuko_ml.train --config configs/cpu_smoke.yaml --task wig

The same command runs on a laptop CPU or a rented GPU; the config sets the
size. Each run writes checkpoints, metrics.json and before/after pictures to
runs/<name>/<task>/.
"""

from __future__ import annotations

import argparse
import json
import math
import random
import time
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
import yaml
from torch.utils.data import DataLoader

from isibuko_ml import labels as L
from isibuko_ml.data.dataset import FitDataset, ParseDataset
from isibuko_ml.models.blocks import count_params
from isibuko_ml.models.fit_net import IsibukoFit
from isibuko_ml.models.parse_net import IsibukoParse
from isibuko_ml import viz


def pick_device(name: str) -> torch.device:
    if name == "auto":
        return torch.device("cuda" if torch.cuda.is_available() else "cpu")
    return torch.device(name)


def masked_l1(a, b, m):
    return (torch.abs(a - b) * m).sum() / (m.sum() * a.shape[1] + 1e-6)


def tv(flow):
    return (flow[..., 1:, :] - flow[..., :-1, :]).abs().mean() + (flow[..., :, 1:] - flow[..., :, :-1]).abs().mean()


def psnr_region(a, b, m):
    mse = (((a - b) ** 2) * m).sum() / (m.sum() * a.shape[1] + 1e-6)
    return float(10 * math.log10(1.0 / max(float(mse), 1e-10)))


def build(task, cfg):
    if task == "parse":
        return IsibukoParse(cfg["width"], cfg["depth"])
    return IsibukoFit(cfg["width"], cfg["depth"])


def fit_losses(out, b, w):
    edit = b["region"] * (1 - b["keep"])
    recon = masked_l1(out["out"], b["target"], edit)
    warp_m = edit * b["product_mask"].clamp(0, 1)
    warped = masked_l1(out["warped"], b["target"], warp_m) if warp_m.sum() > 0 else recon * 0
    smooth = tv(out["flow"])
    total = recon + w["warp"] * warped + w["tv"] * smooth
    return total, {"recon": float(recon), "warp": float(warped), "tv": float(smooth)}


@torch.no_grad()
def evaluate(task, model, loader, device):
    model.eval()
    if task == "parse":
        inter = torch.zeros(L.NUM_CLASSES)
        union = torch.zeros(L.NUM_CLASSES)
        for b in loader:
            pred = model(b["image"].to(device)).argmax(1).cpu()
            for c in range(L.NUM_CLASSES):
                p, t = pred == c, b["label"] == c
                inter[c] += (p & t).sum()
                union[c] += (p | t).sum()
        iou = {n: round(float(i / u), 4) if u > 0 else None for n, i, u in zip(L.NAMES, inter, union)}
        vals = [v for v in iou.values() if v is not None]
        model.train()
        return {"iou_vs_teacher": iou, "miou_vs_teacher": round(sum(vals) / len(vals), 4)}

    l1_m, l1_b, ps_m, ps_b, n = 0.0, 0.0, 0.0, 0.0, 0
    for b in loader:
        b = {k: v.to(device) if torch.is_tensor(v) else v for k, v in b.items()}
        out = model(b["agnostic"], b["region"], b["keep"], b["product"])["out"]
        edit = b["region"] * (1 - b["keep"])
        # Baseline: paste the roughly placed product with no learning at all.
        paste = b["product"] * b["product_mask"] + b["agnostic"] * (1 - b["product_mask"])
        paste = b["agnostic"] * (1 - edit) + paste * edit
        for i in range(out.shape[0]):
            m = edit[i : i + 1]
            l1_m += float(masked_l1(out[i : i + 1], b["target"][i : i + 1], m))
            l1_b += float(masked_l1(paste[i : i + 1], b["target"][i : i + 1], m))
            ps_m += psnr_region(out[i : i + 1], b["target"][i : i + 1], m)
            ps_b += psnr_region(paste[i : i + 1], b["target"][i : i + 1], m)
            n += 1
    model.train()
    return {
        "region_l1_model": round(l1_m / n, 4),
        "region_l1_paste_baseline": round(l1_b / n, 4),
        "region_psnr_model": round(ps_m / n, 2),
        "region_psnr_paste_baseline": round(ps_b / n, 2),
        "images": n,
    }


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--config", type=Path, required=True)
    ap.add_argument("--task", choices=["parse", "clothes", "wig"], required=True)
    ap.add_argument("--data", type=Path, help="overrides data_dir in the config")
    ap.add_argument("--out", type=Path, help="overrides out_dir in the config")
    ap.add_argument("--resume", action="store_true", help="carry on from <out>/<task>/last.pt")
    args = ap.parse_args(argv)

    cfg = yaml.safe_load(open(args.config))
    tcfg = cfg[args.task if args.task == "parse" else "fit"]
    data_dir = args.data or Path(cfg["data_dir"])
    out_dir = (args.out or Path(cfg["out_dir"])) / args.task
    out_dir.mkdir(parents=True, exist_ok=True)
    torch.manual_seed(cfg.get("seed", 0))
    random.seed(cfg.get("seed", 0))
    np.random.seed(cfg.get("seed", 0))
    torch.set_num_threads(cfg.get("cpu_threads", torch.get_num_threads()))
    device = pick_device(cfg.get("device", "auto"))

    size = cfg["image_size"]
    common = dict(size=size, holdout=cfg["holdout"])
    if args.task == "parse":
        train_ds = ParseDataset(data_dir, "train", repeat=cfg.get("repeat", 1), **common)
        val_ds = ParseDataset(data_dir, "val", augment=False, **common)
    else:
        train_ds = FitDataset(data_dir, "train", task=args.task, repeat=cfg.get("repeat", 1), **common)
        val_ds = FitDataset(data_dir, "val", task=args.task, augment=False, **common)
    workers = cfg.get("workers", 0)
    train_dl = DataLoader(train_ds, cfg["batch_size"], shuffle=True, drop_last=True, num_workers=workers)
    val_dl = DataLoader(val_ds, cfg["batch_size"], shuffle=False, num_workers=workers)
    fixed = next(iter(DataLoader(val_ds, min(4, len(val_ds)), shuffle=False)))

    model = build(args.task, tcfg).to(device)
    opt = torch.optim.AdamW(model.parameters(), lr=tcfg["lr"], weight_decay=1e-4)
    steps = tcfg["steps"]
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, tcfg["lr"], total_steps=steps, pct_start=0.1)
    use_amp = device.type == "cuda" and cfg.get("amp", True)
    scaler = torch.amp.GradScaler("cuda", enabled=use_amp)
    print(f"{args.task}: {count_params(model):,} parameters, {len(train_ds.items)} train / {len(val_ds.items)} held-out images, device {device}")

    def save(step, history, before):
        torch.save(
            {
                "model": model.state_dict(),
                "opt": opt.state_dict(),
                "sched": sched.state_dict(),
                "scaler": scaler.state_dict(),
                "cfg": tcfg,
                "task": args.task,
                "step": step,
                "history": history,
                "before": before,
            },
            out_dir / "last.pt",
        )

    if args.resume and (out_dir / "last.pt").exists():
        ck = torch.load(out_dir / "last.pt", map_location=device)
        model.load_state_dict(ck["model"])
        opt.load_state_dict(ck["opt"])
        sched.load_state_dict(ck["sched"])
        scaler.load_state_dict(ck["scaler"])
        step, history, before = ck["step"], ck["history"], ck["before"]
        print(f"resumed at step {step}")
    else:
        before = evaluate(args.task, model, val_dl, device)
        viz.save_samples(args.task, model, fixed, device, out_dir / "samples_step0.jpg")
        history, step = [], 0
    t0 = time.time()
    weights = tcfg.get("loss_weights", {"warp": 0.5, "tv": 0.05})
    while step < steps:
        for b in train_dl:
            if step >= steps:
                break
            b = {k: v.to(device) if torch.is_tensor(v) else v for k, v in b.items()}
            with torch.autocast(device.type, enabled=use_amp):
                if args.task == "parse":
                    logits = model(b["image"])
                    loss = F.cross_entropy(logits, b["label"])
                    parts = {"ce": float(loss)}
                else:
                    out = model(b["agnostic"], b["region"], b["keep"], b["product"])
                    loss, parts = fit_losses(out, b, weights)
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
            step += 1
            if step % cfg.get("log_every", 25) == 0 or step == 1:
                rec = {"step": step, "loss": round(float(loss), 4), **{k: round(v, 4) for k, v in parts.items()}, "sec": round(time.time() - t0, 1)}
                history.append(rec)
                print(json.dumps(rec))
            if step % cfg.get("ckpt_every", 1000) == 0:
                save(step, history, before)

    after = evaluate(args.task, model, val_dl, device)
    viz.save_samples(args.task, model, fixed, device, out_dir / "samples_final.jpg")
    save(step, history, before)
    report = {
        "task": args.task,
        "params": count_params(model),
        "image_size": size,
        "steps": step,
        "train_seconds": round(time.time() - t0, 1),
        "device": str(device),
        "train_images": len(train_ds.items),
        "heldout_images": len(val_ds.items),
        "heldout_before_training": before,
        "heldout_after_training": after,
        "history": history,
    }
    json.dump(report, open(out_dir / "metrics.json", "w"), indent=2)
    print(json.dumps({"before": before, "after": after}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
