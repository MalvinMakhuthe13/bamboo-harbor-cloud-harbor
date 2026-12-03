"""
Train, evaluate and register ISIBUKO's own models.

Evaluation is per class AND per group (hair texture, lighting, device...), so a model that
is good on average but bad for one kind of user can never hide behind an average.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

import numpy as np

import data as D
from models import build, config_hash, weights_hash
from nn import Adam, T, softmax_ce


def iou_table(pred: np.ndarray, gt: np.ndarray, classes: int) -> list[float | None]:
    out = []
    for c in range(classes):
        p = pred == c
        g = (gt == c) & (gt != 255)
        union = (p & (gt != 255)) | g
        out.append(None if not g.any() else float((p & g).sum() / max(1, union.sum())))
    return out


def mean(xs):
    vals = [x for x in xs if x is not None]
    return float(np.mean(vals)) if vals else None


def evaluate(model, manifest: dict) -> dict:
    x, y, metas = D.load(manifest, "val")
    k = len(manifest["classes"])
    if not len(x):
        return {"samples": 0, "miou": None, "per_class": {}, "per_group": {}}
    pred = model.predict(x)
    per_class = iou_table(pred, y, k)
    groups: dict[str, dict[str, list[int]]] = {}
    for i, m in enumerate(metas):
        for g, v in (m.get("groups") or {}).items():
            groups.setdefault(g, {}).setdefault(str(v), []).append(i)
    per_group = {
        g: {v: {"samples": len(ix), "miou": mean(iou_table(pred[ix], y[ix], k))} for v, ix in vals.items()} for g, vals in groups.items()
    }
    return {
        "samples": int(len(x)),
        "miou": mean(per_class),
        "per_class": {manifest["classes"][c]: v for c, v in enumerate(per_class)},
        "per_group": per_group,
    }


def class_weights(y: np.ndarray, k: int, boost: dict[int, float] | None = None) -> np.ndarray:
    counts = np.array([(y == c).sum() for c in range(k)], np.float64) + 1
    w = (counts.sum() / counts) ** 0.5
    w = w / w.mean()
    for c, b in (boost or {}).items():
        w[c] *= b
    return w.astype(np.float32)


def train(manifest: dict, run_dir: Path, cfg: dict, log=print) -> dict:
    """cfg: {width, epochs, batch, lr, seed, boost: {class_id: factor}, minutes}"""
    run_dir.mkdir(parents=True, exist_ok=True)
    k = len(manifest["classes"])
    model_cfg = {"arch": "isibuko-segnet-v1", "classes": k, "width": int(cfg.get("width", 12))}
    model = build(model_cfg, seed=int(cfg.get("seed", 0)))
    x, y, _ = D.load(manifest, "train")
    if not len(x):
        raise ValueError("No admitted training samples: nothing is trained on material without training rights.")
    rng = np.random.default_rng(int(cfg.get("seed", 0)))
    opt = Adam(model.params(), lr=float(cfg.get("lr", 3e-3)))
    weights = class_weights(y, k, {int(a): float(b) for a, b in (cfg.get("boost") or {}).items()})
    batch = int(cfg.get("batch", 8))
    epochs = int(cfg.get("epochs", 30))
    deadline = time.time() + 60 * float(cfg.get("minutes", 60))
    history = []
    started = time.time()
    for ep in range(epochs):
        order = rng.permutation(len(x))
        losses = []
        for i in range(0, len(order), batch):
            ix = order[i : i + batch]
            xb, yb = D.augment(x[ix], y[ix], rng) if cfg.get("augment", True) else (x[ix], y[ix])
            from models import to_input

            loss = softmax_ce(model(T(to_input(xb))), yb.astype(np.int64), weights)
            loss.backward()
            opt.step()
            losses.append(float(loss.v))
        history.append(round(float(np.mean(losses)), 5))
        log(f"epoch {ep + 1}/{epochs} loss {history[-1]:.4f}")
        if time.time() > deadline:
            log("time budget reached")
            break
    state = model.state()
    np.savez_compressed(run_dir / "weights.npz", **state)
    metrics = evaluate(model, manifest)
    record = {
        "model": model_cfg,
        "config_hash": config_hash(model_cfg),
        "weights": str(run_dir / "weights.npz"),
        "weights_hash": weights_hash(state),
        "data_hash": manifest["hash"],
        "spec": manifest["spec"],
        "train_cfg": cfg,
        "loss": history,
        "seconds": round(time.time() - started, 1),
        "metrics": metrics,
        "synthetic_data": manifest.get("synthetic_allowed", False),
    }
    (run_dir / "run.json").write_text(json.dumps(record, indent=1))
    return record
