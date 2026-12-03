"""
RunPod Serverless entry: the GPU only runs (and bills) while a render is happening, and
scales to zero between shoppers. Same request and answer as /v1/tryon.
"""
import os

os.environ.setdefault("WARM", "0")

import runpod  # noqa: E402

from app import Edit, TryOn, edit, engine, render  # noqa: E402

engine("qwen")  # load once per worker, before the first job


def handler(job):
    try:
        data = dict(job["input"])
        if data.pop("mode", None) == "edit":
            return edit(Edit(**data))
        return render(TryOn(**data))
    except Exception as err:  # noqa: BLE001
        return {"error": str(err)[:300]}


runpod.serverless.start({"handler": handler})
