"""
Build try-on training pairs for the live model: frames from shopper clips, dressed by the
ISIBUKO render server.

    python training/live/make_pairs.py --clips data/clips --products data/products \
        --server https://api.runpod.ai/v2/<id> --key $RUNPOD_KEY --out work/pairs --every 0.5

data/products/<id>/product.jpg + kind.txt (wig, hat, glasses, shirt, pants, ...)
Writes work/pairs/<clip>_<t>_<product>/{frame.jpg, product.jpg, render.jpg, meta.json}.
Only use clips of people who agreed in writing to be filmed for training.
"""
import argparse
import base64
import io
import json
import random
import time
import urllib.request
from pathlib import Path

import cv2
from PIL import Image


def data_url(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, "JPEG", quality=92)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


def from_data_url(s: str) -> Image.Image:
    return Image.open(io.BytesIO(base64.b64decode(s.split(",", 1)[1]))).convert("RGB")


def render(server: str, key: str, person: Image.Image, product: Image.Image, category: str) -> Image.Image | None:
    serverless = "api.runpod.ai" in server
    payload = {"person": data_url(person), "garment": data_url(product), "category": category}
    body = json.dumps({"input": payload} if serverless else payload).encode()
    url = server.rstrip("/") + ("/runsync" if serverless else "/v1/tryon")
    req = urllib.request.Request(url, body, {"content-type": "application/json", "authorization": f"Bearer {key}"})
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=180) as res:
                out = json.loads(res.read())
            out = out.get("output", out)
            if out.get("image"):
                return from_data_url(out["image"])
        except Exception as err:  # noqa: BLE001
            print("  retry:", err)
        time.sleep(10 * (attempt + 1))
    return None


def frames(clip: Path, every: float, limit: int):
    cap = cv2.VideoCapture(str(clip))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, int(round(fps * every)))
    i = 0
    n = 0
    while n < limit:
        ok, bgr = cap.read()
        if not ok:
            break
        if i % step == 0:
            yield i / fps, Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))
            n += 1
        i += 1
    cap.release()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--clips", required=True)
    ap.add_argument("--products", required=True)
    ap.add_argument("--server", required=True)
    ap.add_argument("--key", default="")
    ap.add_argument("--out", default="work/pairs")
    ap.add_argument("--every", type=float, default=0.5)
    ap.add_argument("--per-clip", type=int, default=24)
    ap.add_argument("--products-per-frame", type=int, default=2)
    a = ap.parse_args()
    products = []
    for d in sorted(Path(a.products).iterdir()):
        img = next((p for p in d.glob("product.*")), None)
        kind = (d / "kind.txt").read_text().strip() if (d / "kind.txt").exists() else ""
        if img and kind:
            products.append((d.name, Image.open(img).convert("RGB"), kind))
    print(f"{len(products)} products")
    out = Path(a.out)
    for clip in sorted(Path(a.clips).glob("*")):
        if clip.suffix.lower() not in {".mp4", ".mov", ".webm", ".m4v"}:
            continue
        for t, frame in frames(clip, a.every, a.per_clip):
            frame.thumbnail((1024, 1024))
            for pid, prod, kind in random.sample(products, min(a.products_per_frame, len(products))):
                dst = out / f"{clip.stem}_{t:06.2f}_{pid}"
                if (dst / "render.jpg").exists():
                    continue
                r = render(a.server, a.key, frame, prod, kind)
                if r is None:
                    print("  failed", dst.name)
                    continue
                dst.mkdir(parents=True, exist_ok=True)
                frame.save(dst / "frame.jpg", quality=93)
                prod.save(dst / "product.jpg", quality=93)
                r.resize(frame.size).save(dst / "render.jpg", quality=93)
                (dst / "meta.json").write_text(json.dumps({"clip": clip.name, "t": t, "product": pid, "kind": kind}))
                print("  ok", dst.name)


if __name__ == "__main__":
    main()
