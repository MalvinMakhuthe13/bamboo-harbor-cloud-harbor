"""
Datasets for ISIBUKO's own models: intake, rights gate, manifest, splits, loading.

A sample is a folder:
    <pool>/<sample-id>/image.(jpg|png)   the photo or video frame
    <pool>/<sample-id>/labels.png        per-pixel class ids (255 = not labelled)
    <pool>/<sample-id>/meta.json         who, what, rights, consent, provenance, groups

meta.json:
    {"subject": "s-0042",                # same person/product in one split only
     "groups": {"hair_texture": "coily", "lighting": "low", "device": "android-mid"},
     "containsPeople": true,
     "recordKind": "real" | "synthetic",
     "rights": {"rightsBasis": "isibuko-owned" | "commercially-licensed",
                "rightsHolder": "...", "agreementReference": "...",
                "agreementScope": "ai-training", "commercialTraining": true,
                "allowsTraining": true, "consentId": "...",    # consent required when people appear
                "source": "...", "acquired": "2026-12-03", "method": "connector:instagram-own" },
     "reviewer": "...", "annotator": "..."}

Groups describe the picture (hair texture, lighting, device, skin-tone *as annotated for
fairness testing* if the person consented to it), never a person's race or ethnicity. They
exist so every model is measured separately for every kind of user.
"""
from __future__ import annotations

import hashlib
import json
import random
from dataclasses import dataclass
from pathlib import Path

import numpy as np
from PIL import Image

BASIS = ("isibuko-owned", "commercially-licensed")


def rights_problems(meta: dict, allow_synthetic: bool = False) -> list[str]:
    """Why this sample may NOT be used to train. Missing values are reasons, never assumed."""
    r = meta.get("rights") if isinstance(meta.get("rights"), dict) else {}
    why = []
    kind = meta.get("recordKind")
    if kind not in ("real", "synthetic"):
        why.append("recordKind must be 'real' or 'synthetic'.")
    if kind == "synthetic" and not allow_synthetic:
        why.append("Synthetic samples only enter smoke-test datasets.")
    if r.get("rightsBasis") not in BASIS:
        why.append("Rights basis must be isibuko-owned or commercially-licensed.")
    for k, label in (("rightsHolder", "rights holder"), ("agreementReference", "agreement reference"), ("source", "source"), ("acquired", "acquired date"), ("method", "acquisition method")):
        if not str(r.get(k) or "").strip():
            why.append(f"The {label} is missing.")
    if r.get("agreementScope") != "ai-training":
        why.append("The agreement must cover AI training (viewing or product use is not enough).")
    if r.get("commercialTraining") is not True:
        why.append("Commercial training is not granted.")
    if meta.get("containsPeople") is not False:
        # unknown counts as people present
        if r.get("allowsTraining") is not True or not str(r.get("consentId") or "").strip():
            why.append("People appear (or it is not stated that none do): a training consent record is required.")
    if kind == "real":
        reviewer = str(meta.get("reviewer") or "").strip()
        if not reviewer:
            why.append("An independent reviewer has not approved the labels.")
        elif reviewer == str(meta.get("annotator") or "").strip():
            why.append("The reviewer must not be the annotator.")
    return why


@dataclass
class Sample:
    id: str
    image: Path
    labels: Path
    meta: dict


def scan(pool: Path) -> list[Sample]:
    out = []
    for d in sorted(p for p in pool.iterdir() if p.is_dir()) if pool.exists() else []:
        img = next((d / n for n in ("image.png", "image.jpg", "image.jpeg", "image.webp") if (d / n).exists()), None)
        lab = d / "labels.png"
        meta_p = d / "meta.json"
        if img and lab.exists() and meta_p.exists():
            out.append(Sample(d.name, img, lab, json.loads(meta_p.read_text())))
    return out


def file_sha(p: Path) -> str:
    return hashlib.sha256(p.read_bytes()).hexdigest()[:16]


def build_manifest(pool: Path, spec: dict, allow_synthetic: bool = False, val_share: float = 0.2, seed: int = 7) -> dict:
    """Admit samples through the rights gate, split by subject (never the same person or
    product in train and validation), record exactly what went in."""
    admitted, rejected = [], []
    for s in scan(pool):
        why = rights_problems(s.meta, allow_synthetic)
        lab = np.asarray(Image.open(s.labels))
        bad = set(np.unique(lab).tolist()) - set(range(len(spec["classes"]))) - {255}
        if bad:
            why.append(f"Label ids {sorted(bad)} are not classes of {spec['id']}.")
        if why:
            rejected.append({"id": s.id, "reasons": why})
            continue
        admitted.append({"id": s.id, "image": str(s.image), "labels": str(s.labels), "subject": s.meta.get("subject") or s.id, "groups": s.meta.get("groups", {}), "sha": file_sha(s.image), "label_sha": file_sha(s.labels), "kind": s.meta.get("recordKind")})
    subjects = sorted({a["subject"] for a in admitted})
    random.Random(seed).shuffle(subjects)
    n_val = max(1, round(len(subjects) * val_share)) if len(subjects) > 1 else 0
    val_subjects = set(subjects[:n_val])
    for a in admitted:
        a["split"] = "val" if a["subject"] in val_subjects else "train"
    body = json.dumps(sorted((a["sha"], a["label_sha"], a["split"]) for a in admitted)).encode()
    return {
        "spec": spec["id"],
        "classes": spec["classes"],
        "size": spec["size"],
        "admitted": admitted,
        "rejected": rejected,
        "hash": hashlib.sha256(body).hexdigest()[:16],
        "synthetic_allowed": allow_synthetic,
    }


def load(manifest: dict, split: str) -> tuple[np.ndarray, np.ndarray, list[dict]]:
    size = manifest["size"]
    xs, ys, metas = [], [], []
    for a in manifest["admitted"]:
        if a["split"] != split:
            continue
        img = Image.open(a["image"]).convert("RGB").resize((size, size), Image.BILINEAR)
        lab = Image.open(a["labels"]).resize((size, size), Image.NEAREST)
        xs.append(np.asarray(img, np.uint8))
        ys.append(np.asarray(lab, np.uint8))
        metas.append(a)
    if not xs:
        return np.zeros((0, size, size, 3), np.uint8), np.zeros((0, size, size), np.uint8), []
    return np.stack(xs), np.stack(ys), metas


def augment(x: np.ndarray, y: np.ndarray, rng: np.random.Generator) -> tuple[np.ndarray, np.ndarray]:
    """Mirror, light and colour changes, small shifts: the model must not care about them."""
    x = x.copy()
    y = y.copy()
    for i in range(len(x)):
        if rng.random() < 0.5:
            x[i] = x[i, :, ::-1]
            y[i] = y[i, :, ::-1]
        gain = rng.uniform(0.6, 1.35)
        tint = rng.uniform(0.88, 1.12, 3)
        x[i] = np.clip(x[i].astype(np.float32) * gain * tint + rng.uniform(-18, 18), 0, 255).astype(np.uint8)
        dy, dx = rng.integers(-3, 4, 2)
        x[i] = np.roll(x[i], (dy, dx), axis=(0, 1))
        y[i] = np.roll(y[i], (dy, dx), axis=(0, 1))
    return x, y
