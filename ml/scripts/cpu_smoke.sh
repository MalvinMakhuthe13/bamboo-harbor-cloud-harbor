#!/usr/bin/env bash
# Small end-to-end test on a CPU. Run from the ml/ folder.
set -euo pipefail
cd "$(dirname "$0")/.."

DATA=data/openimages
mkdir -p data/models
TEACHER=data/models/selfie_multiclass_256x256.tflite
[ -s "$TEACHER" ] || curl -fsSL -o "$TEACHER" \
  https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite

python -m isibuko_ml.data.openimages --split validation --max-images 700 --out "$DATA"
python -m isibuko_ml.data.openimages --split test --max-images 1200 --out "$DATA"
python -m isibuko_ml.data.pseudo_label --data "$DATA" --teacher "$TEACHER"

for task in parse clothes wig; do
  python -m isibuko_ml.train --config configs/cpu_smoke.yaml --task "$task"
  python -m isibuko_ml.export_onnx --ckpt "runs/cpu_smoke/$task/last.pt" --size 128
done
