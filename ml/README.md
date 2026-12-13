# ISIBUKO's own try-on models (clothes and wigs)

This folder trains the models ISIBUKO owns, so the mirror does not have to
depend on a paid per-second service. It is separate from the web app: nothing
here is installed or deployed with it.

## How it works

```
camera frame ──► IsibukoParse ──► hair / face / skin / clothes map
                                         │
product photo ──► rough placement ──► IsibukoFit (clothes or wig) ──► try-on frame
                 (existing engine,       1. bends the product onto the body
                  face and pose          2. paints only the edit region
                  landmarks)             3. copies every other pixel unchanged
```

- **IsibukoParse** is the shared human-understanding foundation: a small
  network that labels hair, face skin, body skin, clothes and accessories every
  frame. It learns from labels made by an Apache-2.0 teacher (MediaPipe),
  because Open Images has no hair masks. People can later check and fix labels
  by hand, and the fixed labels replace the teacher's.
- **IsibukoFit** is one fitting module per category, with the same design for
  clothes and wigs. It learns a flow that bends the roughly placed product onto
  the body, then paints the edit region. The face and real hairline are passed
  in as "keep", so the model cannot change them: identity and hairline are
  protected by construction, not by hope.
- **Self-supervised training.** Public paired try-on sets (person plus flat
  garment) are research-only, so ISIBUKO does not use them. Instead it cuts
  each person's own clothes or hair out, moves and relights it as a rough
  placement would, clears that region on the photo, and learns to put it back.
  Any photo with a parse map becomes training data.
- **Small on purpose.** At 128 x 128 each model is about 1 to 1.5 MB as ONNX
  and runs in about 6 to 9 ms per frame on a server CPU, which leaves room for
  real time in the browser with WebGPU. The GPU config makes them larger.

## Folder

| Path | What it does |
| --- | --- |
| `DATASETS.md` | Every dataset checked, by licence group. |
| `isibuko_ml/data/openimages.py` | Picks and downloads CC BY 2.0 people photos from Open Images, with an attribution record per image. |
| `isibuko_ml/data/pseudo_label.py` | Crops each person and labels hair, skin and clothes with the teacher. |
| `isibuko_ml/data/dataset.py` | Builds parser and fitting samples (head crops for wigs, torso crops for clothes). |
| `isibuko_ml/models/` | `IsibukoParse` and `IsibukoFit`. |
| `isibuko_ml/train.py` | One training command for every task, CPU or GPU. Writes `metrics.json` and before/after pictures. |
| `isibuko_ml/export_onnx.py` | Exports to ONNX for the browser and checks it matches PyTorch. |
| `configs/` | `cpu_smoke.yaml` (minutes on a laptop) and `gpu_full.yaml` (one rented GPU). |
| `scripts/` | The whole pipeline in one command for each config. |

## Run the small test on a CPU

Needs Python 3.10 or newer and about 2 GB of disk.

```bash
cd ml
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
bash scripts/cpu_smoke.sh
```

On Linux without a desktop, MediaPipe may also need the system EGL library
(`sudo apt-get install libegl1`).

This downloads a few thousand open photos, labels them, trains the parser and
both fitting modules for a few minutes each, and exports them. Results land in
`runs/cpu_smoke/<task>/`: `samples_step0.jpg` (before training),
`samples_final.jpg` (after), and `metrics.json`.

**What the CPU test shows:** the data, labels, training, held-out scoring and
browser export all work, and the models learn (loss falls, held-out scores
improve, and the fitting models beat a plain paste of the product).

**What it does not show:** try-on quality. The images are 128 pixels, the
training is minutes long, and the held-out test puts back each person's own
clothes or hair, which is easier than a new product from a different photo.
Judge quality only after the GPU run and on real product photos.

### First CPU test result (2026-12-12)

965 training and 107 held-out photos, 128 x 128, 1,500 steps per model on a
4-core cloud CPU (5 to 7 minutes each).

| Model | Held-out score before | After | Plain paste of the product |
| --- | --- | --- | --- |
| IsibukoParse (agreement with teacher, mean IoU) | 0.11 | 0.44 | n/a |
| IsibukoFit clothes (error in edit region, lower is better) | 0.201 | 0.085 | 0.172 |
| IsibukoFit wig (error in edit region, lower is better) | 0.231 | 0.077 | 0.204 |

Exported ONNX: 1.2 MB (parser) and 1.5 MB (each fit module), 5 to 8 ms per
frame on that CPU, matching PyTorch to within 0.00001.

The parser agrees with the teacher worst on accessories (0.01) and hair
(0.38), so hair needs more data before it can be trusted, especially coily,
braided and locked hair.

### Longer CPU run (2026-12-13, `configs/cpu_long.yaml`)

4,571 labelled CC BY 2.0 photos (4,342 train, 229 held out), 160 px, wider nets.
Parser 4,000 steps (about 49 min); clothes and wig 3,000 steps each (about 37 min each) on 4 CPU cores.

| Model | Params | Held-out result | First run |
|---|---|---|---|
| Parser | 482k | mIoU vs teacher 0.58 (hair 0.63, face 0.73, clothes 0.64) | 0.44 |
| Clothes fit | 608k | region PSNR 21.0 vs plain paste 13.0 (L1 0.061) | 18.2 |
| Wig fit | 608k | region PSNR 21.7 vs plain paste 12.6 (L1 0.061) | 19.3 |

ONNX at 160 px: parser 2.0 MB, fit models 2.5 MB each, about 12-13 ms a frame on one CPU.
These are copied to `public/models/isibuko/` and used by the mirror's "ISIBUKO's own model (beta)" switch
(`src/lib/tryon/isibuko-engine.ts`). `python -m isibuko_ml.mirror_preview` runs the same steps offline.
On the shop's mannequin wig photos the bob reads well; braids and long straight hair still come out
blurred and blocky, because 160 px is small and the training never saw mannequin photos.

## Run full training on a rented GPU

1. Rent one machine with an NVIDIA GPU with 24 GB or more of memory (for
   example an RTX 4090, L4 or A10) and a PyTorch image. Check the provider's
   current hourly price before you start, and stop the machine when the run
   ends, since most providers charge while it is on.
2. Copy this repo to it, then:

   ```bash
   cd ml
   python3 -m venv .venv && . .venv/bin/activate
   pip install -r requirements.txt
   bash scripts/gpu_full.sh
   ```

   The script downloads the Open Images train tables (the segmentation table
   is about 800 MB), keeps CC BY 2.0 people photos, labels them, then trains
   the parser, the clothes module and the wig module with `configs/gpu_full.yaml`.
3. Before committing to the full run, let it run 500 steps, read the seconds
   per step in the log, and multiply by the steps in the config. That gives the
   real time, and so the real cost, on that machine.
4. Copy back `runs/gpu_full/` (checkpoints, ONNX files, pictures and metrics).
   Keep the `manifest-*.jsonl` files too: they are the attribution record.

Checkpoints are saved every 2,000 steps. If the machine stops, run the same
`python -m isibuko_ml.train` command again with `--resume` to carry on.

## Fairness across hair types and skin tones

The teacher and Open Images were not built for African hair. Before trusting
any result, build a held-out check set that covers coils, braids, locs, short
and bald heads, and a range of skin tones, with each photo's labels checked by
a person. Report scores per group, not only one average. ISIBUKO's own
consented capture (see `DATASETS.md`) is the best way to fill this gap.

## POPIA

Photos of real people are personal information.

- Keep the raw photos, crops and labels out of git (`.gitignore` covers
  `data/` and `runs/`), on storage you control.
- Keep every `manifest-*.jsonl`: it records where each photo came from, its
  licence and its author, so a photo can be found and removed on request.
- Do not train on customers' camera frames unless they opted in to that,
  separately from using the mirror.
- For ISIBUKO's own capture, use a written consent form that says the footage
  trains models.

## Next steps after the GPU run

1. Load the two ONNX models in the mirror with onnxruntime-web (WebGPU), and
   keep Decart Lucy as a switchable option for comparison.
2. Split "clothes" into upper and lower using Open Images and Fashionpedia
   clothing masks.
3. Add a short-video mode: feed the previous frame's output and flow as extra
   inputs so motion stays smooth from frame to frame.
4. Add ISIBUKO's own consented clips and product photos as they come in.
