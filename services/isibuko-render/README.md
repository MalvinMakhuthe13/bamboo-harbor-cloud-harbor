# ISIBUKO render server (Looks and "See it real")

The live mirror runs free on the shopper's phone. This server is the photoreal step. The
shopper taps **See it real**. One photo of them and the product photo come here. The answer is
a picture of them really wearing it: their light, their hair, real folds.

For wigs, hats and glasses, the app can then lift the new piece out of that render. It wears it
**live**, warped to the head, swinging and lit on the phone. The photoreal look keeps moving
with them, with no further GPU cost.

## Endpoints

- `POST /v1/edit`: used by **Looks** (`/looks`), for any category. ISIBUKO's server builds the instruction from the Looks registry (identity and inclusivity rules included) and sends up to 3 images: the shopper, an optional reference and an optional product photo.
- `POST /v1/tryon`: one product photo on the shopper (the mirror's "See it real").
- On RunPod Serverless, send `{"input": {"mode": "edit", ...}}` for `/v1/edit`.

## Models (all allowed for paid use)

| Job | Model | Licence |
|---|---|---|
| Everything (default) | Qwen/Qwen-Image-Edit-2509, two images in | Apache-2.0 |
| 8-step speed-up | lightx2v/Qwen-Image-Lightning (Edit-2509 8-step LoRA) | Apache-2.0 |
| Optional try-on LoRA | set `TRYON_LORA=owner/repo[:file]`, **Apache or MIT only** | check |
| Clothes, sharper (off) | FASHN VTON v1.5 | Apache-2.0, **but its human parser is NVIDIA non-commercial** |

FASHN stays off unless `CLOTHES_ENGINE=fashn` **and** `ALLOW_NONCOMMERCIAL_PARSER=1`. Use that
for testing only. Before you charge money with it, swap its parser or get written clearance.

Do not add IDM-VTON, CatVTON, OOTDiffusion, StableVITON or anything on FLUX.1-dev weights. They
are all non-commercial.

## Run it

**Cheapest: RunPod Serverless.** You pay only while a render runs, and it scales to zero.

1. Build and push the image:
   ```
   docker build -f services/isibuko-render/Dockerfile -t <you>/isibuko-render .   # from the repo root
   docker push <you>/isibuko-render
   ```
2. RunPod, then Serverless, then New Endpoint:
   - image `<you>/isibuko-render`;
   - start command `python handler.py`;
   - GPU 24 GB or more (RTX 4090, L40S or A6000) for bf16, or 48 GB for headroom;
   - max workers 1–2, idle timeout 5 s.
3. In the ISIBUKO app's hosting settings (Vercel → Environment Variables):
   - `ISIBUKO_GPU_URL = https://api.runpod.ai/v2/<endpoint-id>`
   - `ISIBUKO_GPU_KEY = <your RunPod API key>`

**Always on (a pod).** Run `docker run --gpus all -p 8000:8000 -e ISIBUKO_GPU_KEY=<secret> <you>/isibuko-render`.
Then set `ISIBUKO_GPU_URL=https://<pod-url>` and the same `ISIBUKO_GPU_KEY` in the app.

## Cost, roughly

- An 8-step render at 1024 px takes a few seconds on a 4090-class card. Expect about 3–6 s warm.
- At about $0.0003–0.0006 per GPU-second, that is roughly **R0.03–0.06 per render**.
- Decart's live try-on is $0.02 per second, about R22 per minute, per shopper.
- Cold starts (the first render after idle) take 1–2 min unless the weights are baked in. The Dockerfile bakes them; `BAKE=0` skips that.

## ISIBUKO AI (our own model)

`training/isibuko-ai/` trains our own try-on model. It re-implements the CatVTON method on a
base we may use commercially, using our own pairs. To serve it, mount the weights and set
`ENGINE=isibuko` and `ISIBUKO_WEIGHTS=/models/isibuko-ai/attn-latest.safetensors`. If it fails to
load, renders fall back to Qwen.

## Settings

- `QWEN_MODEL`, `LIGHTNING_REPO`, `LIGHTNING_FILE`: swap in a newer Qwen edit model and its Lightning LoRA together (for example 2511).
- `MAX_SIDE` (default 1024): the longest side of the image the model sees.
- `WARM=1`: load the model when the pod boots.
