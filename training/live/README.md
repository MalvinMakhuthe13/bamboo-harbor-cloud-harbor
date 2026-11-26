# Stage 3: ISIBUKO's own live, photoreal try-on (our "Lucy")

How Decart's Lucy does it: a video diffusion model is turned into a **causal, few-step,
frame-by-frame** generator. Each frame is made from the camera frame and the previous output.
So it streams instead of rendering a clip. The open, commercially usable route to the same
thing:

| Piece | Open project | Licence |
|---|---|---|
| Base video model | Wan2.1 T2V 1.3B (fits one 24 GB GPU) | Apache-2.0 |
| Turn it causal and few-step | Self Forcing (guandeh17/Self-Forcing) | weights Apache-2.0 (changed from NC); re-check the code repo's LICENSE before shipping |
| Stream camera video in and out | StreamDiffusionV2 (chenfengxu714/StreamDiffusionV2) | Apache-2.0 |
| Teacher for try-on pairs | Our render server (Qwen-Image-Edit-2509) | Apache-2.0 |

## The plan

1. **Pairs.** Record short phone clips of people (consenting, paid testers). `make_pairs.py`
   samples key frames and asks the render server to dress each one in a product. The result is
   (frame, product photo, photoreal frame) triples, 20–50k of them over a few hundred products.
2. **Teach the conditioning.** Fine-tune Wan2.1-1.3B so the product photo is an extra input.
   Use the same channel concatenation the reference-image variants use, with LoRA.
   - Input: the camera video.
   - Output: the camera video with the product on.
   - Train on the triples, plus temporal smoothing between neighbouring frames.
3. **Make it live.** Run the Self Forcing recipe on the fine-tuned model to distil it to a
   causal 4-step generator. The authors report reproducing their base result in under 16 hours
   on 8 H100s, which is a few hundred dollars rented.
4. **Serve.** Put StreamDiffusionV2's pipeline in front: WebRTC in, frames out, one GPU per few
   shoppers. The phone's live mirror stays the free default. Photoreal live is the premium
   mode.

## Where we stand

- The live mirror is the base layer. It does the warp, swing, light, shadow, occlusion and hair hiding.
- The render server (stage 2) and "Wear this live" also already work: photoreal look, live motion, no GPU per frame.
- Step 1's data builder is here (`make_pairs.py`).
- Steps 2–4 need a rented multi-GPU box and about 2–4 weeks of focused work. Budget about
  $500–1,500 in GPU time for a first model.
