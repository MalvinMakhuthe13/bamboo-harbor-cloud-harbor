"""
The factory deciding its own next experiments: read how the latest models did, find the
weakest class and the weakest group, and write new experiment configs (and data requests)
to try to fix exactly that. Each experiment runs in its own folder and is judged by the
registry gate; nothing it does reaches the app on its own.
"""
from __future__ import annotations

import json
from pathlib import Path

BASE = {"width": 12, "epochs": 30, "batch": 8, "lr": 3e-3, "seed": 0, "augment": True, "minutes": 60}
MIN_PER_GROUP = 30  # fewer validation samples than this for a group = ask for more data


def propose(spec: dict, versions: list[dict], manifest: dict, max_new: int = 3) -> dict:
    tried = {json.dumps(v["train_cfg"], sort_keys=True) for v in versions}
    last = versions[-1] if versions else None
    ideas: list[tuple[str, dict]] = []
    data_requests: list[str] = []

    if not last:
        ideas.append(("first baseline", dict(BASE)))
    else:
        m = last["metrics"]
        cfg = dict(last["train_cfg"])
        losses = last.get("train_loss") or []
        per_class = {c: v for c, v in (m.get("per_class") or {}).items() if v is not None}
        if per_class:
            weak_name = min(per_class, key=per_class.get)
            weak = spec["classes"].index(weak_name)
            boost = dict(cfg.get("boost") or {})
            boost[str(weak)] = round(float(boost.get(str(weak), 1.0)) * 1.6, 2)
            ideas.append((f"weakest class '{weak_name}' ({per_class[weak_name]:.2f}): weight it more", {**cfg, "boost": boost}))
        if (m.get("miou") or 0) < 0.85:
            ideas.append(("underfitting: wider network", {**cfg, "width": min(32, int(cfg.get("width", 12)) + 4)}))
            ideas.append(("underfitting: train longer", {**cfg, "epochs": int(cfg.get("epochs", 30)) * 2, "minutes": float(cfg.get("minutes", 60)) * 2}))
        ideas.append(("different starting point (is the gain real?)", {**cfg, "seed": int(cfg.get("seed", 0)) + 1}))
        ideas.append(("smaller learning rate", {**cfg, "lr": round(float(cfg.get("lr", 3e-3)) / 2, 6)}))
        for g, vals in (m.get("per_group") or {}).items():
            scored = {v: x for v, x in vals.items() if x.get("miou") is not None}
            if len(scored) >= 2:
                worst = min(scored, key=lambda v: scored[v]["miou"])
                best = max(scored, key=lambda v: scored[v]["miou"])
                if scored[best]["miou"] - scored[worst]["miou"] > 0.05:
                    data_requests.append(
                        f"{spec['id']}: {g}={worst} scores {scored[worst]['miou']:.2f} vs {scored[best]['miou']:.2f} for {g}={best}. "
                        f"Collect and label more consented {g}={worst} samples."
                    )
            for v, x in vals.items():
                if x["samples"] < MIN_PER_GROUP:
                    data_requests.append(f"{spec['id']}: only {x['samples']} validation samples for {g}={v}; need ≥{MIN_PER_GROUP} to trust the score.")

    if len(manifest["admitted"]) < spec.get("min_samples", 200):
        data_requests.insert(0, f"{spec['id']}: {len(manifest['admitted'])} admitted samples; the task needs ≥{spec.get('min_samples', 200)} before a model can be trusted.")
    if manifest["rejected"]:
        data_requests.append(f"{spec['id']}: {len(manifest['rejected'])} samples were refused by the rights gate (see manifest.json for why).")

    new = []
    for why, cfg in ideas:
        key = json.dumps(cfg, sort_keys=True)
        if key in tried or any(json.dumps(c, sort_keys=True) == key for _, c in new):
            continue
        new.append((why, cfg))
        if len(new) >= max_new:
            break
    return {"experiments": [{"why": w, "cfg": c} for w, c in new], "data_requests": data_requests}


def write_queue(queue_dir: Path, spec_id: str, plan: dict) -> list[Path]:
    queue_dir.mkdir(parents=True, exist_ok=True)
    out = []
    n = len(list(queue_dir.glob("*.json")))
    for i, e in enumerate(plan["experiments"]):
        p = queue_dir / f"{n + i + 1:04d}-{spec_id}.json"
        p.write_text(json.dumps({"spec": spec_id, **e}, indent=1))
        out.append(p)
    return out
