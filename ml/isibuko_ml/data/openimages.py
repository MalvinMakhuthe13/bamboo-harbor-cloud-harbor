"""Select and download people photos from Open Images V7 for ISIBUKO training.

Only images whose own licence field is CC BY 2.0 are kept. Open Images warns
that it makes no warranty about each image's licence, so every kept image is
written to manifest.jsonl with its author, original page and licence, which is
the attribution record ISIBUKO must keep.

Downloads need no sign-up: the tables come from Google's public bucket and the
images from the CVDF mirror that Open Images' own downloader uses.

Example (small, for a CPU test):
    python -m isibuko_ml.data.openimages --split validation --max-images 120 \
        --out data/openimages
"""

from __future__ import annotations

import argparse
import concurrent.futures as futures
import csv
import json
import os
import sys
import urllib.request
from pathlib import Path

TABLES = {
    "validation": {
        "seg": "https://storage.googleapis.com/openimages/v5/validation-annotations-object-segmentation.csv",
        "info": "https://storage.googleapis.com/openimages/2018_04/validation/validation-images-with-rotation.csv",
    },
    "test": {
        "seg": "https://storage.googleapis.com/openimages/v5/test-annotations-object-segmentation.csv",
        "info": "https://storage.googleapis.com/openimages/2018_04/test/test-images-with-rotation.csv",
    },
    # The train tables are large (the segmentation table is about 800 MB).
    "train": {
        "seg": "https://storage.googleapis.com/openimages/v5/train-annotations-object-segmentation.csv",
        "info": "https://storage.googleapis.com/openimages/2018_04/train/train-images-boxable-with-rotation.csv",
    },
}
IMAGE_URL = "https://open-images-dataset.s3.amazonaws.com/{split}/{image_id}.jpg"
CC_BY_2 = "https://creativecommons.org/licenses/by/2.0/"

# Person classes that have segmentation masks in Open Images.
PERSON_CLASSES = {
    "/m/01g317": "Person",
    "/m/04yx4": "Man",
    "/m/03bt1vf": "Woman",
    "/m/05r655": "Girl",
    "/m/01bl7v": "Boy",
}
# Clothing classes, kept as a hint for later upper/lower clothing labels.
CLOTHING_CLASSES = {
    "/m/09j2d": "Clothing",
    "/m/01n4qj": "Shirt",
    "/m/01d40f": "Dress",
    "/m/0fly7": "Jeans",
    "/m/07mhn": "Trousers",
    "/m/01xyhv": "Suit",
    "/m/01bfm9": "Shorts",
    "/m/02wv6h6": "Skirt",
    "/m/032b3c": "Jacket",
    "/m/01xygc": "Coat",
}


def fetch(url: str, dest: Path) -> Path:
    if dest.exists() and dest.stat().st_size > 0:
        return dest
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(url, timeout=120) as res, open(tmp, "wb") as fh:
        while True:
            chunk = res.read(1 << 20)
            if not chunk:
                break
            fh.write(chunk)
    os.replace(tmp, dest)
    return dest


def select(seg_csv: Path, info_csv: Path, min_area: float, min_height: float):
    """Pick the largest person box per image, licence CC BY 2.0, no rotation."""
    info = {}
    with open(info_csv, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            if row.get("License") != CC_BY_2:
                continue
            rot = (row.get("Rotation") or "").strip()
            if rot not in ("", "0", "0.0"):
                continue
            info[row["ImageID"]] = row

    best: dict[str, dict] = {}
    clothes: dict[str, set] = {}
    with open(seg_csv, newline="", encoding="utf-8") as fh:
        for row in csv.DictReader(fh):
            image_id = row["ImageID"]
            if image_id not in info:
                continue
            label = row["LabelName"]
            if label in CLOTHING_CLASSES:
                clothes.setdefault(image_id, set()).add(CLOTHING_CLASSES[label])
                continue
            if label not in PERSON_CLASSES:
                continue
            x0, x1 = float(row["BoxXMin"]), float(row["BoxXMax"])
            y0, y1 = float(row["BoxYMin"]), float(row["BoxYMax"])
            area = (x1 - x0) * (y1 - y0)
            if area < min_area or (y1 - y0) < min_height:
                continue
            if image_id not in best or area > best[image_id]["area"]:
                best[image_id] = {"area": area, "box": [x0, y0, x1, y1], "label": PERSON_CLASSES[label]}

    picked = []
    for image_id in sorted(best):
        row = info[image_id]
        picked.append(
            {
                "image_id": image_id,
                "person_box": best[image_id]["box"],
                "person_label": best[image_id]["label"],
                "clothing_hint": sorted(clothes.get(image_id, [])),
                "licence": row["License"],
                "author": row.get("Author", ""),
                "author_url": row.get("AuthorProfileURL", ""),
                "landing_url": row.get("OriginalLandingURL", ""),
                "title": row.get("Title", ""),
            }
        )
    return picked


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--split", choices=sorted(TABLES), default="validation")
    ap.add_argument("--out", type=Path, required=True)
    ap.add_argument("--max-images", type=int, default=200)
    ap.add_argument("--min-area", type=float, default=0.12, help="person box area as a share of the image")
    ap.add_argument("--min-height", type=float, default=0.5, help="person box height as a share of the image")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args(argv)

    raw = args.out / "raw"
    seg_csv = fetch(TABLES[args.split]["seg"], raw / f"{args.split}-seg.csv")
    info_csv = fetch(TABLES[args.split]["info"], raw / f"{args.split}-info.csv")
    picked = select(seg_csv, info_csv, args.min_area, args.min_height)
    print(f"{len(picked)} CC BY 2.0 images with a large person mask in {args.split}")
    picked = picked[: args.max_images]

    img_dir = args.out / "images"

    def get(item):
        dest = img_dir / f"{item['image_id']}.jpg"
        try:
            fetch(IMAGE_URL.format(split=args.split, image_id=item["image_id"]), dest)
            item["split"] = args.split
            return item
        except Exception as exc:  # a missing image is skipped, not fatal
            print(f"skip {item['image_id']}: {exc}", file=sys.stderr)
            return None

    kept = []
    with futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        for item in pool.map(get, picked):
            if item:
                kept.append(item)

    manifest = args.out / f"manifest-{args.split}.jsonl"
    with open(manifest, "w", encoding="utf-8") as fh:
        for item in kept:
            fh.write(json.dumps(item, ensure_ascii=False) + "\n")
    print(f"downloaded {len(kept)} images; attribution in {manifest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
