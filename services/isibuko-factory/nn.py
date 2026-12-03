"""
ISIBUKO's own small deep-learning engine: reverse-mode autograd over NumPy arrays.

No PyTorch, no pretrained weights, no external model: every layer, gradient and optimiser
step is here, so the models trained with it are ISIBUKO's from the first weight. It runs on
any CPU (laptop, workstation, CI). It is built for small, fast, mobile-sized models; when
the data grows, the same architecture can be ported to a GPU framework and checked against
this reference implementation.
"""
from __future__ import annotations

import numpy as np

DT = np.float32


class T:
    """A tensor in the graph: value, gradient, and how to push gradients to its parents."""

    __slots__ = ("v", "g", "parents", "back", "name")

    def __init__(self, v, parents=(), back=None, name=""):
        self.v = v.astype(DT, copy=False) if isinstance(v, np.ndarray) else np.asarray(v, DT)
        self.g = None
        self.parents = parents
        self.back = back
        self.name = name

    def backward(self, grad=None):
        order, seen = [], set()

        def visit(t):
            if id(t) in seen:
                return
            seen.add(id(t))
            for p in t.parents:
                visit(p)
            order.append(t)

        visit(self)
        self.g = np.ones_like(self.v) if grad is None else grad
        for t in reversed(order):
            if t.back is not None and t.g is not None:
                t.back(t.g)


def _acc(t: T, g):
    t.g = g if t.g is None else t.g + g


class Param(T):
    def __init__(self, v, name=""):
        super().__init__(v, name=name)


# ---------------------------------------------------------------- operations

def _windows(xp, k, s, ho, wo):
    """(N,C,Hp,Wp) -> (N,C,k,k,ho,wo) view of every k×k window at stride s."""
    n, c, hp, wp = xp.shape
    sn, sc, sh, sw = xp.strides
    return np.lib.stride_tricks.as_strided(xp, (n, c, k, k, ho, wo), (sn, sc, sh, sw, sh * s, sw * s), writeable=False)


def conv2d(x: T, w: Param, b: Param, stride=1, pad=1) -> T:
    """Convolution, weights (Cout, Cin, k, k)."""
    n, c, h, wd = x.v.shape
    co, ci, k, _ = w.v.shape
    xp = np.pad(x.v, ((0, 0), (0, 0), (pad, pad), (pad, pad)))
    ho = (h + 2 * pad - k) // stride + 1
    wo = (wd + 2 * pad - k) // stride + 1
    cols = _windows(xp, k, stride, ho, wo).reshape(n, c * k * k, ho * wo)
    wm = w.v.reshape(co, -1)
    out = np.einsum("of,nfp->nop", wm, cols, optimize=True).reshape(n, co, ho, wo) + b.v.reshape(1, co, 1, 1)

    def back(g):
        gf = g.reshape(n, co, ho * wo)
        _acc(b, gf.sum(axis=(0, 2)))
        _acc(w, np.einsum("nop,nfp->of", gf, cols, optimize=True).reshape(w.v.shape))
        if x.parents or isinstance(x, Param):  # skip the gradient of raw input images
            dcols = np.einsum("of,nop->nfp", wm, gf, optimize=True).reshape(n, c, k, k, ho, wo)
            dxp = np.zeros_like(xp)
            for i in range(k):
                for j in range(k):
                    dxp[:, :, i : i + stride * ho : stride, j : j + stride * wo : stride] += dcols[:, :, i, j]
            _acc(x, dxp[:, :, pad : pad + h, pad : pad + wd])

    return T(out, (x, w, b), back)


def relu(x: T) -> T:
    m = x.v > 0
    return T(x.v * m, (x,), lambda g: _acc(x, g * m))


def up2(x: T) -> T:
    """Nearest-neighbour ×2 upsampling."""
    out = x.v.repeat(2, axis=2).repeat(2, axis=3)

    def back(g):
        n, c, h, w = x.v.shape
        _acc(x, g.reshape(n, c, h, 2, w, 2).sum(axis=(3, 5)))

    return T(out, (x,), back)


def cat(a: T, b: T) -> T:
    ca = a.v.shape[1]
    return T(np.concatenate([a.v, b.v], axis=1), (a, b), lambda g: (_acc(a, g[:, :ca]), _acc(b, g[:, ca:])))


def softmax_ce(logits: T, labels: np.ndarray, weights: np.ndarray | None = None, ignore: int = 255) -> T:
    """Per-pixel softmax cross-entropy. labels (N,H,W) ints; `ignore` pixels don't count."""
    z = logits.v - logits.v.max(axis=1, keepdims=True)
    e = np.exp(z)
    p = e / e.sum(axis=1, keepdims=True)
    valid = labels != ignore
    lab = np.where(valid, labels, 0)
    k = logits.v.shape[1]
    onehot = np.eye(k, dtype=DT)[lab].transpose(0, 3, 1, 2)
    pw = np.ones(k, DT) if weights is None else weights.astype(DT)
    wpix = pw[lab] * valid
    denom = max(1.0, float(wpix.sum()))
    nll = -np.log(np.clip((p * onehot).sum(axis=1), 1e-8, 1.0))
    loss = float((nll * wpix).sum() / denom)

    def back(g):
        _acc(logits, g * (p - onehot) * wpix[:, None] / denom)

    return T(np.asarray(loss, DT), (logits,), back)


# ---------------------------------------------------------------- layers

class Conv:
    def __init__(self, rng, cin, cout, k=3, stride=1, name=""):
        std = np.sqrt(2.0 / (cin * k * k))
        self.w = Param(rng.normal(0, std, (cout, cin, k, k)), name=f"{name}.w")
        self.b = Param(np.zeros(cout), name=f"{name}.b")
        self.stride = stride
        self.pad = k // 2

    def __call__(self, x: T) -> T:
        return conv2d(x, self.w, self.b, self.stride, self.pad)

    def params(self):
        return [self.w, self.b]


class Adam:
    def __init__(self, params, lr=2e-3, b1=0.9, b2=0.999, eps=1e-8, wd=1e-4):
        self.p = params
        self.lr, self.b1, self.b2, self.eps, self.wd = lr, b1, b2, eps, wd
        self.m = [np.zeros_like(p.v) for p in params]
        self.s = [np.zeros_like(p.v) for p in params]
        self.t = 0

    def step(self):
        self.t += 1
        for i, p in enumerate(self.p):
            if p.g is None:
                continue
            g = p.g + self.wd * p.v
            self.m[i] = self.b1 * self.m[i] + (1 - self.b1) * g
            self.s[i] = self.b2 * self.s[i] + (1 - self.b2) * g * g
            mh = self.m[i] / (1 - self.b1**self.t)
            sh = self.s[i] / (1 - self.b2**self.t)
            p.v -= (self.lr * mh / (np.sqrt(sh) + self.eps)).astype(DT)
            p.g = None
