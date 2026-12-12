"""Export trained models to ONNX for the browser (onnxruntime-web, WebGPU).

    python -m isibuko_ml.export_onnx --ckpt runs/cpu_smoke/parse/last.pt --size 128
    python -m isibuko_ml.export_onnx --ckpt runs/cpu_smoke/wig/last.pt --size 128

Checks that ONNX Runtime gives the same output as PyTorch and prints the file
size and the average time per frame on this machine's CPU.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path

import numpy as np
import torch

from isibuko_ml.models.fit_net import IsibukoFit
from isibuko_ml.models.parse_net import IsibukoParse


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--ckpt", type=Path, required=True)
    ap.add_argument("--size", type=int, required=True)
    ap.add_argument("--out", type=Path)
    ap.add_argument("--runs", type=int, default=30)
    args = ap.parse_args(argv)

    ck = torch.load(args.ckpt, map_location="cpu")
    cfg, task = ck["cfg"], ck["task"]
    s = args.size
    if task == "parse":
        model = IsibukoParse(cfg["width"], cfg["depth"])
        inputs = {"rgb": torch.rand(1, 3, s, s)}
        outputs = ["logits"]
    else:
        model = IsibukoFit(cfg["width"], cfg["depth"])
        inputs = {
            "agnostic": torch.rand(1, 3, s, s),
            "region": (torch.rand(1, 1, s, s) > 0.5).float(),
            "keep": torch.zeros(1, 1, s, s),
            "product": torch.rand(1, 3, s, s),
        }
        outputs = ["out"]

        class OutOnly(torch.nn.Module):
            def __init__(self, m):
                super().__init__()
                self.m = m

            def forward(self, agnostic, region, keep, product):
                return self.m(agnostic, region, keep, product)["out"]

        model.load_state_dict(ck["model"])
        model = OutOnly(model)
    if task == "parse":
        model.load_state_dict(ck["model"])
    model.eval()

    out = args.out or args.ckpt.with_name(f"isibuko_{task}_{s}.onnx")
    torch.onnx.export(
        model,
        tuple(inputs.values()),
        str(out),
        input_names=list(inputs),
        output_names=outputs,
        opset_version=17,
        dynamo=False,
    )

    import onnxruntime as ort

    sess = ort.InferenceSession(str(out), providers=["CPUExecutionProvider"])
    feed = {k: v.numpy() for k, v in inputs.items()}
    got = sess.run(None, feed)[0]
    with torch.no_grad():
        want = model(*inputs.values()).numpy()
    diff = float(np.abs(got - want).max())
    sess.run(None, feed)
    t0 = time.perf_counter()
    for _ in range(args.runs):
        sess.run(None, feed)
    ms = (time.perf_counter() - t0) / args.runs * 1000
    report = {
        "task": task,
        "onnx": str(out),
        "size_mb": round(out.stat().st_size / 1e6, 2),
        "input": f"{s}x{s}",
        "max_abs_diff_vs_pytorch": diff,
        "cpu_ms_per_frame": round(ms, 1),
    }
    print(json.dumps(report, indent=2))
    json.dump(report, open(out.with_suffix(".json"), "w"), indent=2)
    return 0 if diff < 1e-3 else 1


if __name__ == "__main__":
    raise SystemExit(main())
