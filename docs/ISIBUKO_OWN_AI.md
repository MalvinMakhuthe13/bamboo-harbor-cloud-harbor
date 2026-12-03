# ISIBUKO's own AI: what exists, what is ours, what is still borrowed

## The pipeline, component by component

| Stage | Component | Status |
|---|---|---|
| DISCOVER | `services/isibuko-research`: nightly, gap-driven, curiosity follow-ups; arXiv, GitHub, YouTube metadata; licence gate | Built, tested, ran live |
| VIEW / INGEST | `services/isibuko-connect`: official logins for YouTube, Instagram, Facebook, TikTok; encrypted tokens; sync into an intake with *view-only* or *owned, needs consent* | Built, tested with simulated platforms. Needs your app registrations to go live |
| ANALYSE / UNDERSTAND | Learning Studio (`/learning`, foundation branch): Gemini extraction with provenance | Exists. Gemini is an adapter, not ISIBUKO's own |
| ANNOTATE | `factory.py intake` turns owned media into draft samples, pre-labelled by ISIBUKO's current champion model; `/annotate` (garments) | Drafts built. A universal label editor is next |
| BUILD DATASETS / VALIDATE | `services/isibuko-factory/data.py`: rights gate, subject-disjoint splits, manifest hash | Built, tested |
| TRAIN | `nn.py` + `models.py`: ISIBUKO's own engine and architecture, trained from random weights | Built, gradient-checked, learns |
| TEST / BENCHMARK | `train.evaluate`: per class and per group, never one average | Built |
| IMPROVE | `planner.py`: writes its own experiments and data requests. `registry.py`: gate and human promotion | Built; ran two nights in the smoke test (0.68 → 0.765) |
| SHIP | `factory.py export` + `src/lib/isibuko-models/segnet.ts`: own browser inference with no library | Built; matches Python on 100% of pixels |

Knowledge (research, Learning Studio) and training (factory) are separate systems. Reading
about a method, or viewing a video, never puts anyone's content into a dataset. Only the
rights gate does, and only with consent, an AI-training scope and an independent review.

## Ours, and borrowed but replaceable

| Capability | Now | ISIBUKO's own replacement |
|---|---|---|
| Live segmentation (hair, skin, clothes) | MediaPipe selfie multiclass (Apache adapter) | `appearance-seg` champion from the factory |
| Face and pose landmarks | MediaPipe (Apache adapter) | Next factory task types: keypoint heads on the same engine |
| Photoreal Looks / "See it real" | Gemini or Qwen-Image-Edit adapters behind one server function | A generative model trained by the factory once the data exists. The CatVTON-style trainer in `training/isibuko-ai` starts from SD 1.5, so it is a stepping stone, not the end state |
| Knowledge extraction | Gemini adapter, with a rules fallback that needs nothing external | An ISIBUKO text and vision model (much later) |

Every borrowed piece sits behind one interface, so it can be swapped out when ISIBUKO's own
model beats it on the same benchmark.

## Honest limits

- **Platforms' rules, not code, limit "learning from social media":**
  - you can sync your own posts and media, plus metadata and embeds of what you follow or like;
  - no platform gives automated download rights to other people's videos, and using your login doesn't change that;
  - training on someone's content needs their permission. Creators can grant it through the Learning Studio.
- **Data is the bottleneck now, not code:**
  - a trustworthy `appearance-seg` needs a few hundred labelled, consented photos (`min_samples` in its spec);
  - those photos need at least 30 per hair texture, lighting and device group to be measured honestly.
- **Speed:**
  - the NumPy engine is fine for small models and the first thousands of samples;
  - big generative models need a GPU framework and rented GPUs, with our own architecture ported and checked against this reference.
- **The system doesn't write new code on its own:**
  - the factory designs its own experiments within its engine and asks for the data it lacks;
  - writing new pipelines or tools is still a reviewed change, by a person or a supervised coding agent;
  - unreviewed self-modifying code in a product that handles people's photos is not something to ship.
