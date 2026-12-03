# ISIBUKO render server. Build from the repo root:  docker build -f services/isibuko-render/Dockerfile -t isibuko-render .
# One image for both modes:
#   Pod (always on):      docker run --gpus all -p 8000:8000 -e ISIBUKO_GPU_KEY=... isibuko-render
#   RunPod Serverless:    set the container start command to: python handler.py
FROM pytorch/pytorch:2.5.1-cuda12.4-cudnn9-runtime
ENV PYTHONUNBUFFERED=1 HF_HOME=/models/hf
WORKDIR /app
COPY services/isibuko-render/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY services/isibuko-render/ /app/
COPY training/isibuko-ai/ /training/isibuko-ai/
# Bake the weights into the image so a cold start does not download ~40 GB.
ARG BAKE=1
RUN if [ "$BAKE" = "1" ]; then python -c "\
from huggingface_hub import snapshot_download as s; \
s('Qwen/Qwen-Image-Edit-2509'); \
s('lightx2v/Qwen-Image-Lightning', allow_patterns=['Qwen-Image-Edit-2509/*8steps*bf16*'])"; fi
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
