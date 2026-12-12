#!/usr/bin/env bash
# Full training on one rented GPU. Run from the ml/ folder.
set -euo pipefail
cd "$(dirname "$0")/.."

DATA=data/openimages_train
mkdir -p data/models
TEACHER=data/models/selfie_multiclass_256x256.tflite
[ -s "$TEACHER" ] || curl -fsSL -o "$TEACHER" \
  https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite

python -m isibuko_ml.data.openimages --split train --max-images 60000 --workers 16 --out "$DATA"
python -m isibuko_ml.data.pseudo_label --data "$DATA" --teacher "$TEACHER" --max-side 768

for task in parse clothes wig; do
  python -m isibuko_ml.train --config configs/gpu_full.yaml --task "$task"
  python -m isibuko_ml.export_onnx --ckpt "runs/gpu_full/$task/last.pt" --size 384
done
