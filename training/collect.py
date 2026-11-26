"""Step 1: turn photos and videos of people wearing products into training examples.

Layout (one folder per product):

    training/data/<product-name>/
        product.jpg          the shop photo (plain background; wigs may be on a mannequin)
        kind.txt             hat | wig | glasses   (optional: taken from the folder name)
        *.jpg *.png          photos of real people wearing it
        *.mp4 *.mov *.webm   videos of real people wearing it (frames taken every 0.5 s)

Output: training/work/<product-name>/ with raw RGBA frames and 468 face landmarks each,
ready for `learn.ts`. Runs on CPU with OpenCV only.

    python3 training/collect.py
"""
from __future__ import annotations

import glob
import json
import os
import sys

import cv2
import numpy as np

from face_mesh import landmarks

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
WORK = os.path.join(HERE, "work")
MAX_EDGE = 640
IMAGES = (".jpg", ".jpeg", ".png", ".webp")
VIDEOS = (".mp4", ".mov", ".webm", ".m4v", ".avi")


def fit(img: np.ndarray) -> np.ndarray:
    h, w = img.shape[:2]
    k = min(1.0, MAX_EDGE / max(h, w))
    return cv2.resize(img, (round(w * k), round(h * k)), interpolation=cv2.INTER_AREA) if k < 1 else img


def write_rgba(path: str, rgb: np.ndarray) -> None:
    h, w = rgb.shape[:2]
    rgba = np.dstack([rgb, np.full((h, w), 255, np.uint8)])
    with open(path, "wb") as f:
        f.write(rgba.tobytes())


def frames_of(path: str, every_s: float = 0.5, limit: int = 40):
    if path.lower().endswith(IMAGES):
        img = cv2.imread(path)
        if img is not None:
            yield os.path.basename(path), img
        return
    cap = cv2.VideoCapture(path)
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(fps * every_s))
    i = n = 0
    while n < limit:
        ok, frame = cap.read()
        if not ok:
            break
        if i % step == 0:
            yield f"{os.path.basename(path)}@{i / fps:.1f}s", frame
            n += 1
        i += 1
    cap.release()


def kind_of(folder: str) -> str | None:
    p = os.path.join(folder, "kind.txt")
    if os.path.exists(p):
        return open(p).read().strip().lower()
    name = os.path.basename(folder).lower()
    for k in ("hat", "cap", "wig", "glasses"):
        if k in name:
            return "hat" if k == "cap" else k
    return None


def main() -> int:
    products = sorted(d for d in glob.glob(os.path.join(DATA, "*")) if os.path.isdir(d))
    if not products:
        print(f"No product folders in {DATA}. See the README.")
        return 1
    total = 0
    for folder in products:
        name = os.path.basename(folder)
        kind = kind_of(folder)
        shop = next((p for p in glob.glob(os.path.join(folder, "product.*")) if p.lower().endswith(IMAGES)), None)
        if not kind or not shop:
            print(f"skip {name}: needs product.jpg and a kind (hat, wig or glasses)")
            continue
        out = os.path.join(WORK, name)
        os.makedirs(out, exist_ok=True)
        prod = fit(cv2.cvtColor(cv2.imread(shop), cv2.COLOR_BGR2RGB))
        write_rgba(os.path.join(out, "product.rgba"), prod)
        meta = {"kind": kind, "product": {"width": prod.shape[1], "height": prod.shape[0]}, "frames": []}
        sources = [p for p in sorted(glob.glob(os.path.join(folder, "*"))) if p != shop and p.lower().endswith(IMAGES + VIDEOS)]
        for src in sources:
            for label, bgr in frames_of(src):
                rgb = fit(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
                face = landmarks(rgb)
                if face is None or face["confidence"] < 0.6:
                    print(f"  {name}: no clear face in {label}")
                    continue
                n = len(meta["frames"])
                write_rgba(os.path.join(out, f"{n:04d}.rgba"), rgb)
                meta["frames"].append({
                    "file": f"{n:04d}.rgba",
                    "source": label,
                    "width": rgb.shape[1],
                    "height": rgb.shape[0],
                    "landmarks": [[round(float(x), 2), round(float(y), 2)] for x, y in face["points"]],
                })
        json.dump(meta, open(os.path.join(out, "meta.json"), "w"))
        print(f"{name} ({kind}): {len(meta['frames'])} usable frames")
        total += len(meta["frames"])
    print(f"done: {total} frames. Next: node --experimental-strip-types training/learn.ts")
    return 0


if __name__ == "__main__":
    sys.exit(main())
