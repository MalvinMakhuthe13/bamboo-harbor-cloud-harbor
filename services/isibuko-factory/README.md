# ISIBUKO training factory: ISIBUKO's own models, from zero

- Every layer, gradient and optimiser step is in `nn.py`, ISIBUKO's own engine on NumPy. There is no PyTorch, no pretrained weights and no outside model.
- The first architecture, `isibuko-segnet-v1`, starts from random numbers. Everything it knows comes from ISIBUKO's own authorised data.
- `src/lib/isibuko-models/segnet.ts` runs the same network in the browser with no library. Tests show it gives the same answers as the Python version.

## The loop (runs nightly, no coaching)

```
connectors ──► intake ──► draft samples ──► label + consent + review ──► RIGHTS GATE ──► manifest
                                    ▲                                                     │
                     champion's guesses as draft labels                                   ▼
report ◄── gate (beats champion overall AND for every group?) ◄── evaluate ◄── train ◄── planner
   │                                                                                       ▲
   └── "what the factory needs from you": data per weak group, consent, reviews ───────────┘
```

- **Planner (`planner.py`).** It reads the last results, finds the weakest class and weakest group, and writes its own next experiments to `queue/`: weight the weak class, widen, train longer, new seed, lower learning rate. It also writes data requests, for example "lighting=low scores 0.63 vs 0.71: collect more".
- **Rights gate (`data.py`).** A sample needs all of the following, and missing values are never assumed:
  - an ISIBUKO-owned or commercially licensed basis;
  - an agreement that covers AI training;
  - commercial training granted;
  - a consent record when people appear (unknown counts as people);
  - an independent reviewer.
- **Splits are by subject:** the same person never appears in both training and validation.
- **Groups:** every model is scored per group (hair texture, length, lighting, device, annotated skin tone for fairness testing). Groups describe the photo and are never inferred ethnicity.
- **Registry (`registry.py`).**
  - Each version records its data hash, configuration, weights hash and metrics.
  - A version is eligible only if it beats the champion overall and is no worse for any group.
  - Models trained on synthetic data can never ship.
  - Promotion is a person's command, and only the champion can be exported to the app.

## Commands

```
python factory.py smoke                                   # synthetic end-to-end check (~1 min)
python factory.py intake  --spec appearance-seg --records ../isibuko-connect/intake
python factory.py manifest --spec appearance-seg          # what is admitted / refused and why
python factory.py nightly --minutes 120                   # plan, train, evaluate, gate, report
python factory.py status
python factory.py promote --spec appearance-seg --version v4 --by "Ntuthuko"
python factory.py export  --spec appearance-seg --version v4 --out ../../public/models/appearance-seg
```

Run it nightly on the workstation:
- **Linux/macOS (cron):** `17 1 * * * cd …/services/isibuko-factory && python3 factory.py --home ~/isibuko-factory nightly --minutes 240`
- **Windows:** create a Task Scheduler task running `python factory.py --home %USERPROFILE%\isibuko-factory nightly --minutes 240`.

Keep `--home` (the data and models) on your machine, not in git.

## Tasks (`specs/`)

| Task | Status |
|---|---|
| `appearance-seg` | Background, hair, face skin, body skin, clothes, accessories. Replaces the third-party segmenter used live today. |
| `nails-seg` | Planned |
| `garment-parts` | Planned |

A new domain is a new spec file. New task types (keypoints, depth, matting) are new heads on the same engine.

## Verified here

- Gradients match numerical checks to about 1e-9.
- The smoke run learned from zero to 0.68 mean IoU. On its second night it chose its own experiments and reached 0.765.
- Browser and Python versions agree on 100% of pixels.

Speed: 64×64 inference takes about 0.3 s in plain JavaScript. That's fine for photos; live video needs the WebGL/WASM kernels (next step). NumPy training is fine for the first thousands of samples. Larger runs can move to a GPU port of the same architecture, checked against this reference implementation.
