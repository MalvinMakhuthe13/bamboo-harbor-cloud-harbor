"""
Any wearable, photoreal: Qwen-Image-Edit-2509 (Apache-2.0) with two pictures in, the shopper
and the product, and an instruction to put the product on the shopper and change nothing else.

Speed: the Lightning LoRA (lightx2v, Apache-2.0) cuts it to 8 steps, a few seconds on one
RTX 4090 / L40S / H100. An optional try-on LoRA (TRYON_LORA, must be Apache/MIT) sharpens
garment transfer.
"""
import os

import torch
from PIL import Image

MODEL = os.environ.get("QWEN_MODEL", "Qwen/Qwen-Image-Edit-2509")
LIGHTNING_REPO = os.environ.get("LIGHTNING_REPO", "lightx2v/Qwen-Image-Lightning")
LIGHTNING_FILES = [
    os.environ.get("LIGHTNING_FILE", "Qwen-Image-Edit-2509/Qwen-Image-Edit-2509-Lightning-8steps-V1.0-bf16.safetensors"),
    "Qwen-Image-Edit-2509/Qwen-Image-Edit-2509-Lightning-8steps-V1.0-fp32.safetensors",
]
TRYON_LORA = os.environ.get("TRYON_LORA", "")  # e.g. "owner/repo" or "owner/repo:file.safetensors"

# What to say for each kind of product. Image 1 is the shopper, image 2 the product.
PROMPTS = {
    "wig": "Replace the hair of the person in image 1 with the wig from image 2: same hairstyle, colour, length, parting and texture. "
    "The person's own hair must not show. Keep the face, skin, expression, pose, clothes, background and lighting of image 1 exactly.",
    "hat": "Put the hat from image 2 on the head of the person in image 1, sitting naturally at the right size on their hair, "
    "with a soft shadow on the forehead. Keep the face, hair below the hat, pose, clothes, background and lighting of image 1 exactly.",
    "glasses": "Put the glasses from image 2 on the face of the person in image 1, resting on the nose and ears at the right size, "
    "with realistic lens reflections. Keep the face, eyes, hair, pose, background and lighting of image 1 exactly.",
    "earrings": "Put the earrings from image 2 on the ears of the person in image 1. Keep everything else in image 1 exactly.",
    "necklace": "Put the necklace from image 2 around the neck of the person in image 1, lying naturally. Keep everything else exactly.",
    "watch": "Put the watch from image 2 on the wrist of the person in image 1. Keep everything else in image 1 exactly.",
    "ring": "Put the ring from image 2 on a finger of the person in image 1. Keep everything else in image 1 exactly.",
    "nails": "Give the person in image 1 the nails from image 2: same shape, length, colour and finish. Keep everything else exactly.",
    "shirt": "Dress the person in image 1 in the top from image 2: same fabric, colour, pattern, cut and fit, with natural folds. "
    "Keep the face, hair, body shape, pose, trousers, background and lighting of image 1 exactly.",
    "pants": "Dress the person in image 1 in the trousers from image 2: same fabric, colour, cut and fit, with natural folds. "
    "Keep the face, hair, body shape, pose, top, background and lighting of image 1 exactly.",
}
NEGATIVE = "different person, changed face, changed identity, cartoon, illustration, extra limbs, blurry, deformed hands, text, watermark"


class QwenTryOn:
    name = "qwen-image-edit"

    def __init__(self):
        from diffusers import QwenImageEditPlusPipeline

        self.pipe = QwenImageEditPlusPipeline.from_pretrained(MODEL, torch_dtype=torch.bfloat16).to("cuda")
        self.steps = 40
        self.cfg = 4.0
        for f in LIGHTNING_FILES:
            try:
                self.pipe.load_lora_weights(LIGHTNING_REPO, weight_name=f, adapter_name="lightning")
                self.steps = 8
                self.cfg = 1.0
                break
            except Exception as err:  # noqa: BLE001 - fall back to the slow, full-step path
                print(f"[qwen] lightning {f} not loaded: {err}")
        if TRYON_LORA:
            repo, _, file = TRYON_LORA.partition(":")
            kw = {"weight_name": file} if file else {}
            self.pipe.load_lora_weights(repo, adapter_name="tryon", **kw)
        adapters = [a for a in ("lightning", "tryon") if a in self.pipe.get_list_adapters().get("transformer", [])]
        if adapters:
            self.pipe.set_adapters(adapters, adapter_weights=[1.0] * len(adapters))

    @torch.inference_mode()
    def edit(self, images: list[Image.Image], prompt: str, seed: int = 7) -> Image.Image:
        """General edit: image 1 is the shopper, then an optional reference and product
        (the instruction from ISIBUKO Looks says which is which)."""
        return self.pipe(
            image=images[:3],
            prompt=prompt,
            negative_prompt=NEGATIVE,
            num_inference_steps=self.steps,
            true_cfg_scale=self.cfg,
            guidance_scale=1.0,
            generator=torch.Generator("cuda").manual_seed(seed),
        ).images[0]

    @torch.inference_mode()
    def __call__(self, person: Image.Image, product: Image.Image, category: str, name: str = "", seed: int = 7) -> Image.Image:
        prompt = PROMPTS.get(category, PROMPTS["hat"])
        if name:
            prompt = f"{prompt} The product is: {name}."
        out = self.pipe(
            image=[person, product],
            prompt=prompt,
            negative_prompt=NEGATIVE,
            num_inference_steps=self.steps,
            true_cfg_scale=self.cfg,
            guidance_scale=1.0,
            generator=torch.Generator("cuda").manual_seed(seed),
        ).images[0]
        return out
