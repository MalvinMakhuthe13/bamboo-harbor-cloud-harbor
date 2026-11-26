"""
Clothes, sharpest garment detail: FASHN VTON v1.5 (Apache-2.0, ~2 GB, flat-lay or model
photos of the garment).

LICENCE WARNING: its human parser (fashn-human-parser) is a SegFormer fine-tune under the
NVIDIA SegFormer licence, which does not allow commercial use. So this engine is OFF unless
ALLOW_NONCOMMERCIAL_PARSER=1, which is for testing only. For paying shoppers either swap the
parser for one with a commercial licence or get FASHN's written clearance first. Until then
clothes go through Qwen-Image-Edit (engines/qwen.py), which is Apache-2.0 end to end.
"""
import os

from PIL import Image

CATEGORY = {"shirt": "tops", "pants": "bottoms", "dress": "one-pieces"}


class FashnTryOn:
    name = "fashn-vton-1.5"

    def __init__(self):
        if os.environ.get("ALLOW_NONCOMMERCIAL_PARSER") != "1":
            raise RuntimeError("FASHN engine is off: its human parser is non-commercial (see engines/fashn.py).")
        from fashn_vton import TryOnPipeline

        self.pipe = TryOnPipeline(weights_dir=os.environ.get("FASHN_WEIGHTS", "/models/fashn"))

    def __call__(self, person: Image.Image, product: Image.Image, category: str, name: str = "", seed: int = 7) -> Image.Image:
        return self.pipe(person_image=person, garment_image=product, category=CATEGORY.get(category, "tops")).images[0]
