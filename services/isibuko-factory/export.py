"""Export a model for the browser: one JSON header + one Float32 binary, read by
src/lib/isibuko-models/segnet.ts (ISIBUKO's own inference, no runtime dependency)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from models import build


def export(weights: Path, model_cfg: dict, classes: list[str], out_dir: Path, version: str) -> Path:
    model = build(model_cfg)
    model.load(dict(np.load(weights)))
    out_dir.mkdir(parents=True, exist_ok=True)
    tensors, offset, blobs = [], 0, []
    for name, v in model.state().items():
        a = np.ascontiguousarray(v, np.float32)
        tensors.append({"name": name, "shape": list(a.shape), "offset": offset})
        offset += a.size
        blobs.append(a.ravel())
    (out_dir / "weights.bin").write_bytes(np.concatenate(blobs).astype("<f4").tobytes())
    header = {**model_cfg, "labels": classes, "version": version, "tensors": tensors, "floats": offset}
    (out_dir / "model.json").write_text(json.dumps(header))
    return out_dir
