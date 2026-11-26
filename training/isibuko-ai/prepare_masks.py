"""
Agnostic masks for training ISIBUKO AI: the region the model must repaint.

For tops: the shopper's clothes on the torso and arms (MediaPipe selfie multiclass, Apache-2.0),
grown a little so the old garment's outline never leaks. For hair (wigs) and hats: all hair
plus the skull above the brows, so the model learns to draw new hair on a "bald" head (the
Stable-Hair idea, re-implemented).

    python training/isibuko-ai/prepare_masks.py --pairs work/pairs

Writes mask.png (white = repaint) next to each render.jpg. Needs `pip install mediapipe opencv-python`
and the model file (downloaded on first run).
"""
import argparse
import json
import urllib.request
from pathlib import Path

import cv2
import numpy as np

MODEL_URL = "https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite"
HAIR, BODY, FACE, CLOTHES = 1, 2, 3, 4


def segmenter(cache: Path):
    import mediapipe as mp
    from mediapipe.tasks.python import BaseOptions
    from mediapipe.tasks.python.vision import ImageSegmenter, ImageSegmenterOptions

    cache.mkdir(parents=True, exist_ok=True)
    model = cache / "selfie_multiclass_256x256.tflite"
    if not model.exists():
        urllib.request.urlretrieve(MODEL_URL, model)
    seg = ImageSegmenter.create_from_options(
        ImageSegmenterOptions(base_options=BaseOptions(model_asset_path=str(model)), output_category_mask=True)
    )

    def run(rgb: np.ndarray) -> np.ndarray:
        res = seg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb)))
        return res.category_mask.numpy_view().copy()

    return run


def mask_for(labels: np.ndarray, kind: str) -> np.ndarray:
    h, w = labels.shape
    k = max(3, round(min(h, w) / 60))
    if kind in ("shirt", "pants", "dress"):
        m = (labels == CLOTHES).astype(np.uint8)
        if kind == "shirt":
            ys = np.where(m.any(1))[0]
            if len(ys):  # tops: the upper part of the clothes only
                cut = ys[0] + int((ys[-1] - ys[0]) * 0.62)
                m[cut:] = 0
            m |= (labels == BODY).astype(np.uint8)  # arms may be covered by new sleeves
        m = cv2.dilate(m, np.ones((k, k), np.uint8), iterations=2)
        return m * 255
    # hair-ish: all hair, plus the skull above the face skin's top
    hair = (labels == HAIR).astype(np.uint8)
    face = (labels == FACE).astype(np.uint8)
    m = hair.copy()
    ys, xs = np.where(face)
    if len(ys):
        top, bot = ys.min(), ys.max()
        cx = int(xs.mean())
        fw = xs.max() - xs.min()
        fh = bot - top
        cv2.ellipse(m, (cx, top + int(fh * 0.1)), (int(fw * 0.62), int(fh * 0.62)), 0, 180, 360, 1, -1)
        if kind == "glasses":
            m = np.zeros_like(m)
            cv2.rectangle(m, (cx - int(fw * 0.6), top + int(fh * 0.2)), (cx + int(fw * 0.6), top + int(fh * 0.55)), 1, -1)
    m = cv2.dilate(m, np.ones((k, k), np.uint8), iterations=2)
    if len(ys) and kind != "glasses":
        # The face below the forehead is never repainted: identity stays the shopper's.
        keep = face.astype(bool).copy()
        keep[: ys.min() + int((ys.max() - ys.min()) * 0.25)] = False
        m[keep] = 0
    return m * 255


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pairs", required=True)
    ap.add_argument("--cache", default="work/models")
    a = ap.parse_args()
    run = segmenter(Path(a.cache))
    n = 0
    for d in sorted(Path(a.pairs).iterdir()):
        r = d / "render.jpg"
        if not r.exists() or (d / "mask.png").exists():
            continue
        kind = json.loads((d / "meta.json").read_text()).get("kind", "shirt")
        rgb = cv2.cvtColor(cv2.imread(str(r)), cv2.COLOR_BGR2RGB)
        cv2.imwrite(str(d / "mask.png"), mask_for(run(rgb), kind))
        n += 1
    print(f"{n} masks written")


if __name__ == "__main__":
    main()
