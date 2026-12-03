"""Synthetic smoke-test pool: proves the whole factory runs end to end. Never ships
(the registry gate refuses models trained on it)."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw


def make_pool(dest: Path, n: int = 60, size: int = 64, seed: int = 0):
    rng = np.random.default_rng(seed)
    for i in range(n):
        d = dest / f"syn-{i:04d}"
        d.mkdir(parents=True, exist_ok=True)
        lighting = "low" if i % 3 == 0 else "bright"
        texture = ["straight", "curly", "coily"][i % 3]
        bg = tuple(int(v) for v in rng.integers(60, 200, 3))
        img = Image.new("RGB", (size, size), bg)
        lab = Image.new("L", (size, size), 0)
        di, dl = ImageDraw.Draw(img), ImageDraw.Draw(lab)
        cx = size // 2 + int(rng.integers(-6, 7))
        # clothes (4), body skin neck (3), face (2), hair (1)
        cloth = tuple(int(v) for v in rng.integers(0, 255, 3))
        di.rectangle([cx - 22, 44, cx + 22, size], fill=cloth); dl.rectangle([cx - 22, 44, cx + 22, size], fill=4)
        skin = tuple(int(v) for v in (np.array([150, 100, 70]) * rng.uniform(0.5, 1.4)).clip(0, 255))
        di.rectangle([cx - 5, 36, cx + 5, 46], fill=skin); dl.rectangle([cx - 5, 36, cx + 5, 46], fill=3)
        hair = tuple(int(v) for v in rng.integers(10, 90, 3))
        r = int(rng.integers(13, 19))
        di.ellipse([cx - r, 8, cx + r, 8 + 2 * r], fill=hair); dl.ellipse([cx - r, 8, cx + r, 8 + 2 * r], fill=1)
        di.ellipse([cx - 9, 16, cx + 9, 40], fill=skin); dl.ellipse([cx - 9, 16, cx + 9, 40], fill=2)
        a = np.asarray(img).astype(np.float32)
        if texture != "straight":  # curl texture as speckle on hair pixels
            m = np.asarray(lab) == 1
            a[m] += rng.normal(0, 25 if texture == "curly" else 40, (m.sum(), 3))
        if lighting == "low":
            a *= 0.45
        a += rng.normal(0, 6, a.shape)
        Image.fromarray(a.clip(0, 255).astype(np.uint8)).save(d / "image.png")
        lab.save(d / "labels.png")
        (d / "meta.json").write_text(json.dumps({
            "subject": f"subj-{i // 2}",
            "recordKind": "synthetic",
            "containsPeople": False,
            "groups": {"hair_texture": texture, "lighting": lighting},
            "rights": {"rightsBasis": "isibuko-owned", "rightsHolder": "ISIBUKO", "agreementReference": "generated", "agreementScope": "ai-training",
                       "commercialTraining": True, "source": "synth.py", "acquired": "2026-12-03", "method": "procedural"},
        }))
