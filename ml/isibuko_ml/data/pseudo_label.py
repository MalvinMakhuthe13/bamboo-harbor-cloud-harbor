"""Crop each person and label hair, skin and clothes with a teacher model.

Open Images has person and clothing masks but no hair masks, so ISIBUKO
labels every crop with MediaPipe's Selfie Multiclass segmenter (Apache-2.0)
and then trains its own, smaller parser on those labels. The teacher is a
replaceable adapter: once people check and correct labels by hand, the
corrected labels replace the teacher's.

Example:
    python -m isibuko_ml.data.pseudo_label --data data/openimages \
        --teacher models/selfie_multiclass_256x256.tflite
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
from PIL import Image

from isibuko_ml import labels as L


def crop_box(size, box, pad=0.08):
    w, h = size
    x0, y0, x1, y1 = box
    bw, bh = x1 - x0, y1 - y0
    x0, x1 = max(0.0, x0 - pad * bw), min(1.0, x1 + pad * bw)
    y0, y1 = max(0.0, y0 - pad * bh), min(1.0, y1 + pad * bh)
    return int(x0 * w), int(y0 * h), int(round(x1 * w)), int(round(y1 * h))


def make_segmenter(teacher: Path):
    import mediapipe as mp
    from mediapipe.tasks import python as mp_python
    from mediapipe.tasks.python import vision

    opts = vision.ImageSegmenterOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(teacher)),
        output_category_mask=True,
        output_confidence_masks=True,
    )
    seg = vision.ImageSegmenter.create_from_options(opts)

    def run(rgb: np.ndarray):
        res = seg.segment(mp.Image(image_format=mp.ImageFormat.SRGB, data=np.ascontiguousarray(rgb)))
        cat = np.squeeze(res.category_mask.numpy_view()).astype(np.uint8).copy()
        conf = np.stack([np.squeeze(m.numpy_view()) for m in res.confidence_masks], 0)
        return cat, conf.max(0)

    run.close = seg.close
    return run


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--data", type=Path, required=True, help="folder with manifest-<split>.jsonl files and images/")
    ap.add_argument("--teacher", type=Path, required=True)
    ap.add_argument("--max-side", type=int, default=512)
    ap.add_argument("--min-hair", type=float, default=0.01)
    ap.add_argument("--min-clothes", type=float, default=0.05)
    args = ap.parse_args(argv)

    teacher_sha = hashlib.sha256(args.teacher.read_bytes()).hexdigest()
    run = make_segmenter(args.teacher)
    crops, lbls = args.data / "crops", args.data / "labels"
    crops.mkdir(exist_ok=True)
    lbls.mkdir(exist_ok=True)

    kept = dropped = 0
    out = open(args.data / "labelled.jsonl", "w", encoding="utf-8")
    lines = [ln for mf in sorted(args.data.glob("manifest-*.jsonl")) for ln in open(mf, encoding="utf-8")]
    for line in lines:
        item = json.loads(line)
        src = args.data / "images" / f"{item['image_id']}.jpg"
        if not src.exists():
            continue
        img = Image.open(src).convert("RGB")
        img = img.crop(crop_box(img.size, item["person_box"]))
        scale = args.max_side / max(img.size)
        if scale < 1:
            img = img.resize((round(img.width * scale), round(img.height * scale)), Image.BICUBIC)
        rgb = np.asarray(img)
        cat, conf = run(rgb)
        share = np.bincount(cat.ravel(), minlength=L.NUM_CLASSES) / cat.size
        if share[L.HAIR] < args.min_hair or share[L.CLOTHES] < args.min_clothes:
            dropped += 1
            continue
        img.save(crops / f"{item['image_id']}.jpg", quality=95)
        Image.fromarray(cat).save(lbls / f"{item['image_id']}.png")
        item.update(
            {
                "label_source": "teacher:mediapipe-selfie-multiclass",
                "teacher_sha256": teacher_sha,
                "mean_confidence": round(float(conf.mean()), 4),
                "class_share": {n: round(float(s), 4) for n, s in zip(L.NAMES, share)},
                "human_checked": False,
            }
        )
        out.write(json.dumps(item, ensure_ascii=False) + "\n")
        kept += 1
    out.close()
    run.close()
    print(f"labelled {kept} crops, dropped {dropped} without enough visible hair or clothes")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
