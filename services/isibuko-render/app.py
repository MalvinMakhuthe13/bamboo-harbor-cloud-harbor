"""
ISIBUKO render server: the shopper's photo + a product photo in, the shopper really wearing
it out. Runs on one rented GPU (RunPod, Vast, Lambda...), billed per second, open models with
commercial licences only.

    POST /v1/edit    {"prompt": "...", "images": [shopper, reference?, product?]} (ISIBUKO Looks)
                  -> {"image": dataURL, "engine": "...", "ms": 4210}
    POST /v1/tryon   {"person": dataURL, "garment": dataURL, "category": "wig", "name": "..."}
                  -> {"image": dataURL, "engine": "qwen-image-edit", "ms": 4210}
    GET  /v1/health

Auth: send "Authorization: Bearer $ISIBUKO_GPU_KEY" when that variable is set (always set it
in production). The ISIBUKO app calls this from its server, never from the browser.
"""
import base64
import io
import os
import threading
import time

from fastapi import FastAPI, Header, HTTPException
from PIL import Image, ImageOps
from pydantic import BaseModel, Field

KEY = os.environ.get("ISIBUKO_GPU_KEY", "")
CLOTHES = {"shirt", "pants", "dress"}
MAX_SIDE = int(os.environ.get("MAX_SIDE", "1024"))

app = FastAPI(title="ISIBUKO render server")
_engines: dict = {}
_lock = threading.Lock()


def engine(kind: str):
    """Load each model once, on first use (cold start ~1-2 min, then seconds per render)."""
    with _lock:
        if kind not in _engines:
            if kind == "fashn":
                from engines.fashn import FashnTryOn

                _engines[kind] = FashnTryOn()
            elif kind == "isibuko":
                from engines.isibuko import IsibukoTryOn

                _engines[kind] = IsibukoTryOn()
            else:
                from engines.qwen import QwenTryOn

                _engines[kind] = QwenTryOn()
        return _engines[kind]


def pick(category: str) -> str:
    # Our own trained model, once it is good enough to switch on (ENGINE=isibuko).
    if os.environ.get("ENGINE") == "isibuko" and os.environ.get("ISIBUKO_WEIGHTS"):
        return "isibuko"
    if category in CLOTHES and os.environ.get("CLOTHES_ENGINE", "qwen") == "fashn":
        return "fashn"
    return "qwen"


def decode(data_url: str) -> Image.Image:
    try:
        raw = base64.b64decode(data_url.split(",", 1)[1])
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert("RGB")
    except Exception as err:  # noqa: BLE001
        raise HTTPException(400, "Unreadable image") from err
    img.thumbnail((MAX_SIDE, MAX_SIDE))
    return img


def encode(img: Image.Image) -> str:
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=92)
    return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode()


class TryOn(BaseModel):
    person: str = Field(max_length=12_000_000)
    garment: str = Field(max_length=12_000_000)
    category: str = Field(max_length=20)
    name: str = Field(default="", max_length=120)
    seed: int = 7


def render(req: TryOn) -> dict:
    person = decode(req.person)
    product = decode(req.garment)
    kind = pick(req.category)
    started = time.time()
    try:
        out = engine(kind)(person, product, req.category, req.name, req.seed)
    except RuntimeError as err:
        if kind in ("fashn", "isibuko"):  # switched off or weights missing: fall back to Qwen
            print(f"[render] {err}; using qwen")
            out = engine("qwen")(person, product, req.category, req.name, req.seed)
            kind = "qwen"
        else:
            raise
    # Same size as the shopper's photo, so the app can line it up pixel for pixel.
    out = out.convert("RGB").resize(person.size, Image.LANCZOS)
    return {"image": encode(out), "engine": _engines[kind].name, "ms": int((time.time() - started) * 1000)}


class Edit(BaseModel):
    prompt: str = Field(max_length=6000)
    images: list[str] = Field(min_length=1, max_length=3)
    seed: int = 7


def edit(req: Edit) -> dict:
    """ISIBUKO Looks: any category, built instruction, 1-3 images (shopper first)."""
    pics = [decode(x) for x in req.images]
    started = time.time()
    out = engine("qwen").edit(pics, req.prompt, req.seed)
    out = out.convert("RGB").resize(pics[0].size, Image.LANCZOS)
    return {"image": encode(out), "engine": _engines["qwen"].name, "ms": int((time.time() - started) * 1000)}


@app.post("/v1/edit")
def edit_route(req: Edit, authorization: str = Header(default="")):
    if KEY and authorization != f"Bearer {KEY}":
        raise HTTPException(401, "Bad key")
    return edit(req)


@app.post("/v1/tryon")
def tryon(req: TryOn, authorization: str = Header(default="")):
    if KEY and authorization != f"Bearer {KEY}":
        raise HTTPException(401, "Bad key")
    return render(req)


@app.get("/v1/health")
def health():
    import torch

    return {"ok": True, "gpu": torch.cuda.get_device_name(0) if torch.cuda.is_available() else None, "loaded": list(_engines)}


if os.environ.get("WARM", "1") == "1":
    # Load the main model at boot so the first shopper does not wait for it.
    threading.Thread(target=lambda: engine("qwen"), daemon=True).start()
