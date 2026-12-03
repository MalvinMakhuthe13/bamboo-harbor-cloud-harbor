"""
ISIBUKO model architectures, defined on ISIBUKO's own engine (nn.py).

IsibukoSegNet: a small U-shaped network for per-pixel labelling (hair / face skin / body
skin / clothes / background, nails, garment parts...). Three scales, skip connections,
nearest-neighbour upsampling: cheap enough to run live in a phone browser.
"""
from __future__ import annotations

import hashlib
import json

import numpy as np

from nn import Conv, T, cat, relu, up2


class IsibukoSegNet:
    arch = "isibuko-segnet-v1"

    def __init__(self, classes: int, width: int = 12, seed: int = 0):
        r = np.random.default_rng(seed)
        c = width
        self.classes, self.width = classes, width
        self.layers = {
            "e1a": Conv(r, 3, c, name="e1a"),
            "e1b": Conv(r, c, c, name="e1b"),
            "e2a": Conv(r, c, 2 * c, stride=2, name="e2a"),
            "e2b": Conv(r, 2 * c, 2 * c, name="e2b"),
            "e3a": Conv(r, 2 * c, 4 * c, stride=2, name="e3a"),
            "e3b": Conv(r, 4 * c, 4 * c, name="e3b"),
            "d2": Conv(r, 6 * c, 2 * c, name="d2"),
            "d1": Conv(r, 3 * c, c, name="d1"),
            "head": Conv(r, c, classes, k=1, name="head"),
        }

    def __call__(self, x: T) -> T:
        L = self.layers
        e1 = relu(L["e1b"](relu(L["e1a"](x))))
        e2 = relu(L["e2b"](relu(L["e2a"](e1))))
        e3 = relu(L["e3b"](relu(L["e3a"](e2))))
        d2 = relu(L["d2"](cat(up2(e3), e2)))
        d1 = relu(L["d1"](cat(up2(d2), e1)))
        return L["head"](d1)

    def params(self):
        return [p for l in self.layers.values() for p in l.params()]

    def predict(self, images: np.ndarray, batch: int = 8) -> np.ndarray:
        """images (N,H,W,3) uint8, H and W divisible by 4 -> labels (N,H,W)."""
        out = []
        for i in range(0, len(images), batch):
            x = T(to_input(images[i : i + batch]))
            out.append(self(x).v.argmax(axis=1).astype(np.uint8))
        return np.concatenate(out) if out else np.zeros((0,), np.uint8)

    # weights
    def state(self) -> dict[str, np.ndarray]:
        return {p.name: p.v for p in self.params()}

    def load(self, state: dict[str, np.ndarray]):
        for p in self.params():
            if p.name not in state or state[p.name].shape != p.v.shape:
                raise ValueError(f"weights do not match {self.arch}: {p.name}")
            p.v[...] = state[p.name]

    def config(self) -> dict:
        return {"arch": self.arch, "classes": self.classes, "width": self.width}


def to_input(images: np.ndarray) -> np.ndarray:
    """uint8 NHWC -> float NCHW in [-1, 1]."""
    return (images.astype(np.float32) / 127.5 - 1.0).transpose(0, 3, 1, 2)


def weights_hash(state: dict[str, np.ndarray]) -> str:
    h = hashlib.sha256()
    for k in sorted(state):
        h.update(k.encode())
        h.update(np.ascontiguousarray(state[k]).tobytes())
    return h.hexdigest()[:16]


ARCHS = {IsibukoSegNet.arch: IsibukoSegNet}


def build(config: dict, seed: int = 0):
    return ARCHS[config["arch"]](config["classes"], config.get("width", 12), seed)


def config_hash(config: dict) -> str:
    return hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest()[:12]
