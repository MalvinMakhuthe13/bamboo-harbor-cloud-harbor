"""
ISIBUKO AI: our own try-on model (training/isibuko-ai/train_catstyle.py), served next to Qwen.
Switch on with ISIBUKO_WEIGHTS=/models/isibuko-ai/attn-latest.safetensors (and ENGINE=isibuko).

Needs an agnostic mask: made here from the shopper photo with MediaPipe selfie multiclass,
the same way the training masks were made.
"""
import os
import sys
from pathlib import Path

import numpy as np
import torch
from PIL import Image

# In the repo: <root>/training/isibuko-ai; in the container: /training/isibuko-ai.
for up in Path(__file__).resolve().parents:
    cand = up / "training" / "isibuko-ai"
    if cand.exists():
        sys.path.insert(0, str(cand))
        break

BASE = "stable-diffusion-v1-5/stable-diffusion-inpainting"
H, W = 512, 384


class IsibukoTryOn:
    name = "isibuko-ai"

    def __init__(self):
        from diffusers import StableDiffusionInpaintPipeline
        from safetensors.torch import load_file

        from prepare_masks import segmenter  # type: ignore

        self.pipe = StableDiffusionInpaintPipeline.from_pretrained(BASE, torch_dtype=torch.float16, safety_checker=None).to("cuda")
        weights = load_file(os.environ["ISIBUKO_WEIGHTS"])
        missing = self.pipe.unet.load_state_dict({k: v.half() for k, v in weights.items()}, strict=False)
        print(f"[isibuko] loaded {len(weights)} tensors; {len(missing.unexpected_keys)} unexpected")
        self.seg = segmenter(Path(os.environ.get("MODEL_CACHE", "/models/mp")))

    @torch.inference_mode()
    def __call__(self, person: Image.Image, product: Image.Image, category: str, name: str = "", seed: int = 7) -> Image.Image:
        from prepare_masks import mask_for  # type: ignore
        from train_catstyle import fit_product  # type: ignore  (same sizing as training)

        size = person.size
        p = person.convert("RGB").resize((W, H), Image.BICUBIC)
        m = Image.fromarray(mask_for(self.seg(np.asarray(p)), category)).convert("L")
        g = fit_product(product.convert("RGB"))
        canvas = Image.new("RGB", (W * 2, H))
        canvas.paste(p, (0, 0))
        canvas.paste(g, (W, 0))
        mask = Image.new("L", (W * 2, H), 0)
        mask.paste(m, (0, 0))
        out = self.pipe(
            prompt="",
            image=canvas,
            mask_image=mask,
            height=H,
            width=W * 2,
            num_inference_steps=30,
            guidance_scale=1.0,
            generator=torch.Generator("cuda").manual_seed(seed),
        ).images[0]
        left = out.crop((0, 0, W, H))
        # Only the repainted area changes; everything else is the shopper's own photo.
        a = np.asarray(m.resize(size, Image.BILINEAR), dtype=np.float32)[..., None] / 255
        res = np.asarray(left.resize(size, Image.LANCZOS), dtype=np.float32) * a + np.asarray(person.convert("RGB"), dtype=np.float32) * (1 - a)
        return Image.fromarray(res.clip(0, 255).astype(np.uint8))
