"""Training samples for the parser and for the fitting modules.

Fitting is trained self-supervised, so no paired "person + flat garment"
photos are needed (the public paired sets are research-only). For each
photo we cut out the person's own clothes or hair, move and light it a little
as if the app had placed a product roughly, grey out that region on the
person, and train the model to put the clothes or hair back exactly.

For wigs the edit region is the hair plus a band around it, so the model can
draw shorter or longer styles, but never the face: the face and the real
hairline are passed in as "keep" and stay untouched.
"""

from __future__ import annotations

import json
import math
import random
from pathlib import Path

import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image
from torch.utils.data import Dataset

from isibuko_ml import labels as L

GREY = 0.5


def letterbox(img: Image.Image, lbl: Image.Image, size: int):
    scale = size / max(img.size)
    w, h = max(1, round(img.width * scale)), max(1, round(img.height * scale))
    img = img.resize((w, h), Image.BICUBIC)
    lbl = lbl.resize((w, h), Image.NEAREST)
    canvas = Image.new("RGB", (size, size), (128, 128, 128))
    lcanvas = Image.new("L", (size, size), L.BACKGROUND)
    ox, oy = (size - w) // 2, (size - h) // 2
    canvas.paste(img, (ox, oy))
    lcanvas.paste(lbl, (ox, oy))
    return canvas, lcanvas


def focus_crop(img: Image.Image, lbl: Image.Image, classes, margin: float, rng: random.Random | None):
    """Square crop around the given classes, so a head or a torso fills the frame."""
    a = np.isin(np.asarray(lbl), list(classes))
    if a.sum() < 16:
        return img, lbl
    ys, xs = np.nonzero(a)
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    side = max(x1 - x0, y1 - y0) * (1 + margin)
    if rng is not None:  # a little zoom and shift, like a camera that moves
        side *= rng.uniform(0.9, 1.15)
        cx += rng.uniform(-0.06, 0.06) * side
        cy += rng.uniform(-0.06, 0.06) * side
    box = tuple(int(round(v)) for v in (cx - side / 2, cy - side / 2, cx + side / 2, cy + side / 2))
    return img.crop(box), lbl.crop(box)  # areas outside the photo become black / background


def read_split(data_dir: Path, split: str, holdout: float, seed: int = 0):
    items = [json.loads(x) for x in open(data_dir / "labelled.jsonl", encoding="utf-8")]
    items.sort(key=lambda d: d["image_id"])
    rng = random.Random(seed)
    rng.shuffle(items)
    n_hold = max(1, int(round(len(items) * holdout)))
    return items[:n_hold] if split == "val" else items[n_hold:]


def dilate(mask: torch.Tensor, r: int) -> torch.Tensor:
    if r <= 0:
        return mask
    return F.max_pool2d(mask[None], 2 * r + 1, 1, r)[0]


def head_window(face: torch.Tensor) -> torch.Tensor:
    """A box around the face where its own hair can be, so hair belonging to
    other people further away in the photo is not counted as this person's."""
    h, w = face.shape
    if face.sum() < 8:
        return torch.ones_like(face)
    ys, xs = torch.nonzero(face, as_tuple=True)
    y0, y1, x0, x1 = ys.min().item(), ys.max().item(), xs.min().item(), xs.max().item()
    fh, fw = y1 - y0 + 1, x1 - x0 + 1
    box = torch.zeros_like(face)
    box[max(0, int(y0 - 1.0 * fh)) : min(h, int(y1 + 2.0 * fh)), max(0, int(x0 - 1.2 * fw)) : min(w, int(x1 + 1.2 * fw))] = 1
    return box


def random_affine(t: torch.Tensor, rot: float, scale: float, shift: float, rng: random.Random):
    """Move a (C, H, W) tensor a little, the error a rough placement makes."""
    a = math.radians(rng.uniform(-rot, rot))
    s = rng.uniform(1 - scale, 1 + scale)
    tx, ty = rng.uniform(-shift, shift), rng.uniform(-shift, shift)
    theta = torch.tensor(
        [[math.cos(a) / s, -math.sin(a) / s, tx], [math.sin(a) / s, math.cos(a) / s, ty]], dtype=t.dtype
    )
    grid = F.affine_grid(theta[None], (1, *t.shape), align_corners=False)
    return F.grid_sample(t[None], grid, mode="bilinear", padding_mode="zeros", align_corners=False)[0]


class PeopleDataset(Dataset):
    focus: tuple = ()
    focus_margin: float = 0.6

    def __init__(self, data_dir, split="train", size=128, holdout=0.12, augment=True, repeat=1):
        self.dir = Path(data_dir)
        self.items = read_split(self.dir, split, holdout)
        self.size = size
        self.augment = augment and split == "train"
        self.repeat = repeat

    def __len__(self):
        return len(self.items) * self.repeat

    def load(self, idx, rng):
        item = self.items[idx % len(self.items)]
        img = Image.open(self.dir / "crops" / f"{item['image_id']}.jpg").convert("RGB")
        lbl = Image.open(self.dir / "labels" / f"{item['image_id']}.png")
        if self.augment and rng.random() < 0.5:
            img, lbl = img.transpose(Image.FLIP_LEFT_RIGHT), lbl.transpose(Image.FLIP_LEFT_RIGHT)
        if self.focus:
            img, lbl = focus_crop(img, lbl, self.focus, self.focus_margin, rng if self.augment else None)
        img, lbl = letterbox(img, lbl, self.size)
        x = torch.from_numpy(np.asarray(img).copy()).permute(2, 0, 1).float() / 255
        y = torch.from_numpy(np.asarray(lbl).copy()).long()
        if self.augment:
            # Lighting change on the whole frame (both input and target).
            x = (x * rng.uniform(0.8, 1.2) + rng.uniform(-0.06, 0.06)).clamp(0, 1)
        return item, x, y


class ParseDataset(PeopleDataset):
    def __getitem__(self, idx):
        rng = random.Random(idx * 7919 + (random.getrandbits(32) if self.augment else 0))
        _, x, y = self.load(idx, rng)
        return {"image": x, "label": y}


class FitDataset(PeopleDataset):
    """task is "clothes" or "wig"."""

    def __init__(self, *args, task="clothes", **kwargs):
        super().__init__(*args, **kwargs)
        assert task in ("clothes", "wig")
        self.task = task
        if task == "wig":  # head and shoulders
            self.focus, self.focus_margin = (L.HAIR, L.FACE_SKIN), 0.7
        else:  # upper body and clothes
            self.focus, self.focus_margin = (L.CLOTHES, L.FACE_SKIN), 0.15

    def __getitem__(self, idx):
        seed = idx * 104729 + (random.getrandbits(32) if self.augment else 0)
        rng = random.Random(seed)
        item, x, y = self.load(idx, rng)
        s = self.size
        face = (y == L.FACE_SKIN).float()[None]
        if self.task == "clothes":
            source = (y == L.CLOTHES).float()[None]
            keep = ((y == L.FACE_SKIN) | (y == L.HAIR)).float()[None]
            region = dilate(source, max(1, s // 64))
        else:
            source = (y == L.HAIR).float()[None] * head_window(face[0])[None]
            keep = dilate(face, max(1, s // 128))  # face and real hairline stay
            region = dilate(source, max(2, s // 24))  # room for other lengths
        region = region * (1 - keep)

        # The product as the app would place it: the true region, a bit off.
        product = x * source
        moved = random_affine(torch.cat([product, source], 0), 8.0, 0.12, 0.08, rng)
        p_rgb, p_mask = moved[:3], moved[3:4]
        p_rgb = (p_rgb * rng.uniform(0.85, 1.15)).clamp(0, 1)  # product photo lit differently
        product = p_rgb * p_mask + GREY * (1 - p_mask)

        edit = region
        agnostic = x * (1 - edit) + GREY * edit
        return {
            "image_id": item["image_id"],
            "target": x,
            "agnostic": agnostic,
            "region": region,
            "keep": keep,
            "product": product,
            "product_mask": p_mask,
        }
