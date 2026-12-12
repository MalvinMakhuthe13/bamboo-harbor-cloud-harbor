"""Before/after pictures so each change can be judged by eye."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageDraw

from isibuko_ml import labels as L


def to_img(t: torch.Tensor) -> Image.Image:
    a = (t.detach().float().clamp(0, 1).permute(1, 2, 0).cpu().numpy() * 255).round().astype(np.uint8)
    return Image.fromarray(a)


def colour_labels(lbl: torch.Tensor, base: torch.Tensor | None = None) -> Image.Image:
    pal = np.array(L.PALETTE, dtype=np.float32) / 255
    rgb = torch.from_numpy(pal[lbl.cpu().numpy()]).permute(2, 0, 1)
    if base is not None:
        rgb = 0.55 * rgb + 0.45 * base.cpu()
    return to_img(rgb)


def grid(rows, headers, cell):
    head = 18
    w, h = cell * len(headers), head + cell * len(rows)
    canvas = Image.new("RGB", (w, h), (245, 245, 245))
    d = ImageDraw.Draw(canvas)
    for j, name in enumerate(headers):
        d.text((j * cell + 4, 3), name, fill=(20, 20, 20))
    for i, row in enumerate(rows):
        for j, im in enumerate(row):
            canvas.paste(im.resize((cell, cell)), (j * cell, head + i * cell))
    return canvas


@torch.no_grad()
def save_samples(task, model, batch, device, path: Path, cell: int = 160):
    model.eval()
    rows = []
    if task == "parse":
        x = batch["image"].to(device)
        pred = model(x).argmax(1).cpu()
        for i in range(x.shape[0]):
            rows.append([to_img(x[i]), colour_labels(batch["label"][i], x[i]), colour_labels(pred[i], x[i])])
        headers = ["photo", "teacher labels", "ISIBUKO parser"]
    else:
        b = {k: v.to(device) if torch.is_tensor(v) else v for k, v in batch.items()}
        out = model(b["agnostic"], b["region"], b["keep"], b["product"])
        edit = b["region"] * (1 - b["keep"])
        paste = b["product"] * b["product_mask"] + b["agnostic"] * (1 - b["product_mask"])
        paste = b["agnostic"] * (1 - edit) + paste * edit
        for i in range(b["target"].shape[0]):
            rows.append(
                [
                    to_img(b["target"][i]),
                    to_img(b["agnostic"][i]),
                    to_img(b["product"][i]),
                    to_img(paste[i]),
                    to_img(out["out"][i]),
                ]
            )
        headers = ["real photo", "region cleared", "product placed", "plain paste", "ISIBUKO fit"]
    model.train()
    path.parent.mkdir(parents=True, exist_ok=True)
    grid(rows, headers, cell).save(path, quality=90)
