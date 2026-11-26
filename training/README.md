# Teaching ISIBUKO how products really sit

The photo try-on puts a hat, wig or pair of glasses on a face using rules ("a cap band sits a
little below the hairline, about head-wide"). This folder replaces guesswork with what real
photos and videos show. It runs on an ordinary computer — no graphics card, no paid service.

## What it learns

For every photo or video frame of a real person wearing a product, it finds the face (Google's
MediaPipe face mesh, the same 468 points the app uses), then searches the **lift, size,
sideways shift and tilt** at which the shop's product photo lines up best with what is on
their head — by colour and by outline. The median per kind of product (hat, wig, glasses) is
written to `src/lib/tryon/placement.ts`, which the app adds to every photo try-on.

Tested on known answers: placements are recovered to within ~0.5% of face height, ~5% of size
and ~1° of tilt, in about 0.15 s per frame.

It also learns from **shoppers**: every time someone nudges the Hairline or Size slider on a
photo try-on, the app records it. In Studio, "Download fit data for training" exports them;
drop the file into `training/data/shopper-tweaks/` and the next run folds them in (needs at
least 5 per kind).

## How to run it

1. Python 3 with `opencv-python` and `numpy` (`pip install opencv-python numpy`), and Node 22.
2. Put examples in `training/data/` — one folder per product:

   ```
   training/data/beige-cap/
       product.jpg      the shop photo (plain background, front-on is best)
       kind.txt         hat   (or wig / glasses; optional if the folder name says it)
       thandi.jpg       photos of real people wearing it
       sipho.mp4        videos of people wearing it (a frame every 0.5 s is used)
   ```

   Good examples: faces turned less than ~30°, the product clearly visible, many different
   people. Phone videos of staff or customers trying products on are ideal.

3. Run:

   ```bash
   python3 training/collect.py                          # faces found in every photo and frame
   node --experimental-strip-types training/learn.ts --dry-run   # see what would be learned
   node --experimental-strip-types training/learn.ts             # write it into the app
   ```

   `training/report.json` lists every frame, what was found and whether it was used.

## Honest limits

- When a product is on the head, it hides the person's real hairline, so training uses an
  average hairline position worked out from the face. With many different people this evens
  out; the app itself still detects each shopper's real hairline live.
- A worn product nudges the face mesh by a few percent (hair over the eyes, a brim over the
  brows). Face size is taken as the middle of three independent measures to limit this.
- This learns *placement*. Making the product look photographed rather than pasted (light,
  shadows, real hair hidden under a wig) is the next stage and needs a GPU — see below.

## Next stage (GPU, free tiers are enough to start)

Train small on-phone models on Kaggle or Google Colab GPUs and export them to ONNX for the app:

1. **Hair segmentation** — to hide the shopper's own hair under a wig and blend wig edges.
2. **Image harmonisation** — to match the product's light and colour to the room it is in.
3. **Fit-from-photo regression** — predict placement directly from the face, trained on the
   examples this folder produces.

Use datasets whose licences allow commercial use, and record each licence next to the data.

## Model licences

`models/face_detection_full_range.tflite` and `models/face_landmark.tflite` are Google's
MediaPipe models (Apache 2.0), as packaged by patlevin/face-detection-tflite (MIT,
`models/face_landmark.LICENSE`).
