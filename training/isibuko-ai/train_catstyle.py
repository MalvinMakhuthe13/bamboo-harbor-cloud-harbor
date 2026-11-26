"""
Train ISIBUKO AI's own photoreal try-on model, re-implementing the CatVTON method (Chong et
al. 2024) from the paper on a base we may use commercially.

The method:
- The shopper (with the area to repaint masked out) and the product photo are concatenated
  side by side into one image.
- An inpainting UNet repaints the masked area while "looking across" at the product through
  its own self-attention.
- Only the self-attention layers are trained (~50M parameters): one GPU, days not weeks.

Base: Stable Diffusion 1.5 inpainting (CreativeML OpenRAIL-M: commercial use allowed within
its use restrictions). Data: our own pairs (training/live/make_pairs.py + prepare_masks.py).

    pip install torch diffusers transformers accelerate safetensors pillow
    python training/isibuko-ai/train_catstyle.py --pairs work/pairs --out work/isibuko-ai --steps 20000
    python training/isibuko-ai/train_catstyle.py --pairs work/pairs --check   # data check only, no GPU

One RTX 4090 / L40S: about 1.5 s per step at batch 4, 512x384 → 20k steps ≈ 8 h ≈ $6–15 rented.
"""
import argparse
import json
import random
from pathlib import Path

from PIL import Image

BASE = "stable-diffusion-v1-5/stable-diffusion-inpainting"
H, W = 512, 384


def find_pairs(root: Path, kinds: set[str] | None):
    out = []
    for d in sorted(root.iterdir()):
        if all((d / f).exists() for f in ("render.jpg", "product.jpg", "mask.png", "meta.json")):
            kind = json.loads((d / "meta.json").read_text()).get("kind", "")
            if not kinds or kind in kinds:
                out.append(d)
    return out


def fit_product(img: Image.Image) -> Image.Image:
    """The product photo centred on white at the training size, proportions kept."""
    k = min(W / img.width, H / img.height) * 0.94
    small = img.resize((max(1, round(img.width * k)), max(1, round(img.height * k))), Image.BICUBIC)
    out = Image.new("RGB", (W, H), (255, 255, 255))
    out.paste(small, ((W - small.width) // 2, (H - small.height) // 2))
    return out


def load_triplet(d: Path):
    person = Image.open(d / "render.jpg").convert("RGB").resize((W, H), Image.BICUBIC)
    garment = fit_product(Image.open(d / "product.jpg").convert("RGB"))
    mask = Image.open(d / "mask.png").convert("L").resize((W, H), Image.NEAREST)
    return person, garment, mask


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pairs", required=True)
    ap.add_argument("--out", default="work/isibuko-ai")
    ap.add_argument("--kinds", default="", help="comma list, e.g. shirt or wig,hat")
    ap.add_argument("--steps", type=int, default=20000)
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--lr", type=float, default=1e-5)
    ap.add_argument("--drop", type=float, default=0.1, help="share of steps with the product hidden (for guidance)")
    ap.add_argument("--save-every", type=int, default=2000)
    ap.add_argument("--check", action="store_true")
    a = ap.parse_args()

    pairs = find_pairs(Path(a.pairs), set(filter(None, a.kinds.split(","))))
    print(f"{len(pairs)} usable pairs")
    if a.check or not pairs:
        for d in pairs[:3]:
            p, g, m = load_triplet(d)
            print(d.name, p.size, g.size, m.size, "repaint share", round(sum(1 for v in m.tobytes() if v > 127) / (W * H), 3))
        return

    import torch
    import torch.nn.functional as F
    from diffusers import AutoencoderKL, DDPMScheduler, UNet2DConditionModel
    from safetensors.torch import save_file
    from transformers import CLIPTextModel, CLIPTokenizer

    dev = "cuda"
    dtype = torch.bfloat16
    vae = AutoencoderKL.from_pretrained(BASE, subfolder="vae", torch_dtype=dtype).to(dev).eval()
    unet = UNet2DConditionModel.from_pretrained(BASE, subfolder="unet").to(dev)
    sched = DDPMScheduler.from_pretrained(BASE, subfolder="scheduler")
    # No text: one empty-prompt embedding, computed once (the product image is the condition).
    tok = CLIPTokenizer.from_pretrained(BASE, subfolder="tokenizer")
    te = CLIPTextModel.from_pretrained(BASE, subfolder="text_encoder").to(dev)
    with torch.no_grad():
        empty = te(tok([""], padding="max_length", max_length=77, return_tensors="pt").input_ids.to(dev))[0]
    del te

    # Train only self-attention (the CatVTON insight), freeze the rest.
    unet.requires_grad_(False)
    train = []
    for name, p in unet.named_parameters():
        if ".attn1." in name:
            p.requires_grad_(True)
            train.append((name, p))
    print(f"training {sum(p.numel() for _, p in train) / 1e6:.1f}M parameters")
    unet.enable_gradient_checkpointing()
    opt = torch.optim.AdamW([p for _, p in train], lr=a.lr, weight_decay=1e-2)

    def to_t(img: Image.Image):
        import numpy as np

        return torch.from_numpy(np.asarray(img, dtype="float32") / 127.5 - 1).permute(2, 0, 1)

    def batch():
        ps, gs, ms = [], [], []
        for d in random.sample(pairs, min(a.batch, len(pairs))):
            p, g, m = load_triplet(d)
            if random.random() < 0.5:  # mirror both, keeps them consistent
                p, g, m = (x.transpose(Image.FLIP_LEFT_RIGHT) for x in (p, g, m))
            ps.append(to_t(p))
            gs.append(to_t(g))
            import numpy as np

            ms.append(torch.from_numpy((np.asarray(m) > 127).astype("float32"))[None])
        return torch.stack(ps).to(dev), torch.stack(gs).to(dev), torch.stack(ms).to(dev)

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    unet.train()
    for step in range(1, a.steps + 1):
        person, garment, mask = batch()
        if random.random() < a.drop:
            garment = torch.zeros_like(garment)
        masked_person = person * (1 - mask)
        # Side by side: [shopper | product] — the model sees both in one canvas.
        full = torch.cat([person, garment], dim=3)
        cond = torch.cat([masked_person, garment], dim=3)
        m2 = torch.cat([mask, torch.zeros_like(mask)], dim=3)
        with torch.no_grad():
            lat = vae.encode(full.to(dtype)).latent_dist.sample() * vae.config.scaling_factor
            clat = vae.encode(cond.to(dtype)).latent_dist.sample() * vae.config.scaling_factor
            mlat = F.interpolate(m2, size=lat.shape[-2:], mode="nearest")
        noise = torch.randn_like(lat)
        t = torch.randint(0, sched.config.num_train_timesteps, (lat.shape[0],), device=dev).long()
        noisy = sched.add_noise(lat, noise, t)
        inp = torch.cat([noisy, mlat.to(noisy.dtype), clat], dim=1).float()
        with torch.autocast("cuda", dtype=dtype):
            pred = unet(inp, t, encoder_hidden_states=empty.expand(lat.shape[0], -1, -1)).sample
        # Loss on the shopper's half only: that is the picture we sell.
        half = lat.shape[-1] // 2
        loss = F.mse_loss(pred[..., :half].float(), noise[..., :half].float())
        loss.backward()
        torch.nn.utils.clip_grad_norm_([p for _, p in train], 1.0)
        opt.step()
        opt.zero_grad(set_to_none=True)
        if step % 50 == 0:
            print(f"step {step} loss {loss.item():.4f}")
        if step % a.save_every == 0 or step == a.steps:
            save_file({n: p.detach().to("cpu", torch.float16).contiguous() for n, p in train}, out / f"attn-{step}.safetensors")
            save_file({n: p.detach().to("cpu", torch.float16).contiguous() for n, p in train}, out / "attn-latest.safetensors")
            print("saved", step)


if __name__ == "__main__":
    main()
