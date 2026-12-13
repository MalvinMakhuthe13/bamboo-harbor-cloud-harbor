"""Runs the same steps as src/lib/tryon/isibuko-engine.ts on a person photo and a product photo,
with the exported ONNX models, so the mirror path can be checked without a browser.

python -m isibuko_ml.mirror_preview --models runs/cpu_long/onnx --person p.jpg --product w.jpg --task wig --out o.jpg
"""

import argparse

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageFilter

from . import labels as L


def chw(img: Image.Image) -> np.ndarray:
    return (np.asarray(img.convert("RGB"), np.float32) / 255).transpose(2, 0, 1)


def letterbox(img, s):
    side = max(img.size)
    ox, oy = (side - img.width) / 2, (side - img.height) / 2
    canvas = Image.new("RGB", (side, side), (128, 128, 128))
    canvas.paste(img, (int(ox), int(oy)))
    return chw(canvas.resize((s, s), Image.BICUBIC)), (-ox, -oy, side - ox, side - oy)


def square_crop(img, box, s):
    x0, y0, x1, y1 = (int(round(v)) for v in box)
    return chw(img.crop((x0, y0, x1, y1)).resize((s, s), Image.BICUBIC))


def largest(m):
    """Keeps the biggest connected blob, so a few stray pixels do not stretch a box."""
    on = m > 0.5
    seen = np.zeros_like(on)
    best = []
    h, w = on.shape
    for sy, sx in zip(*np.nonzero(on)):
        if seen[sy, sx]:
            continue
        stack, blob = [(sy, sx)], []
        seen[sy, sx] = True
        while stack:
            y, x = stack.pop()
            blob.append((y, x))
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < h and 0 <= xx < w and on[yy, xx] and not seen[yy, xx]:
                    seen[yy, xx] = True
                    stack.append((yy, xx))
        if len(blob) > len(best):
            best = blob
    out = np.zeros(m.shape, np.float32)
    for y, x in best:
        out[y, x] = 1
    return out


def bbox(m):
    ys, xs = np.nonzero(largest(m))
    if len(xs) < 8:
        return None
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


def dilate(m, r):
    out = m.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            out = np.maximum(out, np.roll(np.roll(m, dy, 0), dx, 1))
    return out


def head_window(face):
    b = bbox(face)
    s = face.shape[0]
    w = np.zeros_like(face)
    if b is None:
        return w + 1
    x0, y0, x1, y1 = b
    fw, fh = x1 - x0, y1 - y0
    yy, xx = np.mgrid[0:s, 0:s]
    w[(xx >= x0 - 1.2 * fw) & (xx < x1 + 1.2 * fw) & (yy >= y0 - fh) & (yy < y1 + 2 * fh)] = 1
    return w


def focus_box(lbl, frame, ids, margin, s):
    b = bbox(np.isin(lbl, ids).astype(np.float32))
    if b is None:
        return None
    k = (frame[2] - frame[0]) / s
    cx = frame[0] + (b[0] + b[2]) / 2 * k
    cy = frame[1] + (b[1] + b[3]) / 2 * k
    side = max(b[2] - b[0], b[3] - b[1]) * k * (1 + margin)
    return cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2


def place(p, pmask, frm, to, uniform, s):
    sx = (to[2] - to[0]) / (frm[2] - frm[0])
    sy = sx if uniform else (to[3] - to[1]) / (frm[3] - frm[1])
    yy, xx = np.mgrid[0:s, 0:s]
    px = np.round(frm[0] + (xx - to[0]) / sx).astype(int)
    py = np.round(frm[1] + (yy - to[1]) / sy).astype(int)
    ok = (px >= 0) & (py >= 0) & (px < s) & (py < s)
    px, py = px.clip(0, s - 1), py.clip(0, s - 1)
    mask = (ok & (pmask[py, px] > 0.5)).astype(np.float32)
    rgb = np.where(mask[None] > 0, p[:, py, px], 0.5).astype(np.float32)
    return rgb, mask


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--models", required=True)
    ap.add_argument("--person", required=True)
    ap.add_argument("--product", required=True)
    ap.add_argument("--task", choices=["wig", "clothes"], required=True)
    ap.add_argument("--size", type=int, default=160)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    s, wig = a.size, a.task == "wig"
    parse_s = ort.InferenceSession(f"{a.models}/parse.onnx")
    fit_s = ort.InferenceSession(f"{a.models}/{a.task}.onnx")

    def parse(x):
        return parse_s.run(None, {parse_s.get_inputs()[0].name: x[None]})[0][0].argmax(0)

    focus = [L.HAIR, L.FACE_SKIN] if wig else [L.CLOTHES, L.FACE_SKIN]
    margin = 0.7 if wig else 0.15
    person = Image.open(a.person).convert("RGB")
    item = Image.open(a.product).convert("RGB")

    w, frame = letterbox(person, s)
    box = focus_box(parse(w), frame, focus, margin, s)
    x = square_crop(person, box, s)
    y = parse(x)
    face = (y == L.FACE_SKIN).astype(np.float32)

    pw, pframe = letterbox(item, s)
    pbox = focus_box(parse(pw), pframe, focus, margin, s) or pframe
    p = square_crop(item, pbox, s)
    py = parse(p)
    pface = (py == L.FACE_SKIN).astype(np.float32)
    psrc = ((py == L.HAIR) * head_window(pface)).astype(np.float32) if wig else (py == L.CLOTHES).astype(np.float32)

    if wig:
        rgb, pmask = place(p, psrc, bbox(pface), bbox(face), True, s)
        keep = dilate(face, max(1, s // 128))
        own = (y == L.HAIR) * head_window(face)
        grow = max(2, s // 24)
    else:
        rgb, pmask = place(p, psrc, bbox(psrc), bbox((y == L.CLOTHES).astype(np.float32)), False, s)
        keep = np.isin(y, [L.FACE_SKIN, L.HAIR]).astype(np.float32)
        own = (y == L.CLOTHES)
        grow = max(1, s // 64)
    region = dilate(np.maximum(own.astype(np.float32), pmask), grow) * (1 - keep)
    agn = x * (1 - region) + 0.5 * region
    feeds = {"agnostic": agn[None], "region": region[None, None], "keep": keep[None, None], "product": rgb[None]}
    out = fit_s.run(None, {k: v.astype(np.float32) for k, v in feeds.items()})[0][0].clip(0, 1)

    soft = (region + dilate(region, 1)) / 2
    ramp = np.minimum(np.arange(s), np.arange(s)[::-1]).clip(0, 8) / 8  # fade at the crop's edge
    soft = soft * np.minimum(ramp[:, None], ramp[None, :])
    patch = Image.fromarray((out.transpose(1, 2, 0) * 255).astype(np.uint8))
    alpha = Image.fromarray((soft * 255).astype(np.uint8))
    bx = [int(round(v)) for v in box]
    side = bx[2] - bx[0]
    patch, alpha = patch.resize((side, side), Image.BICUBIC), alpha.resize((side, side), Image.BILINEAR)
    result = person.copy()
    result.paste(patch, (bx[0], bx[1]), alpha.filter(ImageFilter.GaussianBlur(1)))

    def tile(im):
        im = im.copy()
        im.thumbnail((360, 480))
        bg = Image.new("RGB", (360, 480), (240, 238, 232))
        bg.paste(im, ((360 - im.width) // 2, (480 - im.height) // 2))
        return bg

    sheet = Image.new("RGB", (360 * 3, 480), "white")
    for i, im in enumerate([person, item, result]):
        sheet.paste(tile(im), (i * 360, 0))
    sheet.save(a.out, quality=90)
    print("saved", a.out)


if __name__ == "__main__":
    main()
