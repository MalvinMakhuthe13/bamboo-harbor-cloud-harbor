# ISIBUKO AI: what we learned from the research, and how we rebuild it as our own

Ideas and methods in papers are free to learn from and re-implement. What we may **not** do
with non-commercial (NC) work is copy its code, use its trained weights, or train on its
datasets (VITON-HD, DressCode and DeepFashion are all NC). So ISIBUKO re-implements the
methods itself and trains only on:
- data we own or are licensed to use;
- outputs of commercially usable models (our render server).

Not legal advice. Have a lawyer glance at it before launch.

## Live, on the phone (built, in `src/lib/tryon/`)

| Paper / idea | What it teaches | Where ISIBUKO does it |
|---|---|---|
| One Euro filter (Casiez 2012) | Kill jitter without lag | `realism-core.ts` OneEuro |
| CP-VTON / VITON geometric matching (NC code) | Warp the garment to the body before blending | `garment.ts`: measured collar, seams, sleeves and an affine body fit instead of a learned matcher |
| Linear blend skinning (games) | Sleeves follow bones | `garment.ts` upper-arm + forearm bones; free sleeves as separate parts |
| Shading transfer / intrinsic images | Real folds come from the real body | `live-render.ts` foldsFrom: the shopper's own top's light-and-dark laid over the new one |
| Push-pull inpainting (Gortler 1996) | Fill what is hidden smoothly | `realism-core.ts` pushPullFill: afro and old-top removal |
| Stable-Hair (NC): "bald converter" first | Remove the old hair before adding new | Skull cap + background plate before the wig: `live-render.ts` hideHair |
| Mass-spring hair (classic) | Hair lags, swings, settles | Two springs, plus a delay down the length so motion travels as a wave |

## Photoreal, on the GPU (what we copy in method, train ourselves)

| Model (licence) | The method in one line | ISIBUKO version |
|---|---|---|
| **CatVTON** (NC weights) | Put person and garment side by side in one image, train only the self-attention of an inpainting UNet. No garment encoder, ~50M trainable parameters. | `train_catstyle.py` on Stable Diffusion 1.5 inpainting (CreativeML OpenRAIL-M, commercial use allowed within its use rules) |
| IDM-VTON (NC) | A second UNet reads the garment; its features are injected into the main UNet's self-attention. | Later: heavier, sharper logos and text |
| OOTDiffusion (NC) | "Outfitting fusion": concatenate garment tokens in self-attention. | Same family as CatVTON; covered by the spatial concat |
| StableVITON (NC) | Zero-initialised cross-attention blocks for garment alignment. | Option if logos warp badly |
| Stable-Hair / HairFastGAN (NC / base unclear) | Make the person bald, then transfer the hairstyle from a reference. | `train_catstyle.py --kind hair`: the agnostic mask covers the whole skull plus hair, the reference is the wig photo |
| Lucy / MirageLSD (closed), Self Forcing, StreamDiffusionV2 (Apache) | Causal few-step video diffusion, streamed frame by frame. | `training/live/`: distil the CatVTON-style model into a streaming one |

## Data

1. **Teacher pairs:** `training/live/make_pairs.py` asks our render server (Apache models) to dress frames of consenting testers.
2. **Real pairs:** shoppers who opt in and photograph themselves in a product they bought. Their consent form must say "used to train ISIBUKO". This is the best data there is.
3. **Masks:** `prepare_masks.py` uses MediaPipe selfie multiclass (Apache), with no NC human parser.

The order to get there:
- a few thousand pairs give a first CatVTON-style model;
- about 20k pairs give a good one;
- distilling that model into a streaming one is what ends up looking like Decart.
