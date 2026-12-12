"""Small building blocks sized for phones and browsers (depthwise separable)."""

from __future__ import annotations

import torch
from torch import nn
import torch.nn.functional as F


class SepConv(nn.Module):
    """Depthwise 3x3 then pointwise 1x1, with norm and activation."""

    def __init__(self, cin: int, cout: int, stride: int = 1):
        super().__init__()
        self.dw = nn.Conv2d(cin, cin, 3, stride, 1, groups=cin, bias=False)
        self.pw = nn.Conv2d(cin, cout, 1, bias=False)
        self.norm = nn.GroupNorm(max(1, cout // 8), cout)
        self.act = nn.SiLU(inplace=True)

    def forward(self, x):
        return self.act(self.norm(self.pw(self.dw(x))))


class Block(nn.Module):
    def __init__(self, cin: int, cout: int, stride: int = 1):
        super().__init__()
        self.a = SepConv(cin, cout, stride)
        self.b = SepConv(cout, cout)
        self.skip = None if (cin == cout and stride == 1) else nn.Conv2d(cin, cout, 1, stride, bias=False)

    def forward(self, x):
        y = self.b(self.a(x))
        return y + (x if self.skip is None else self.skip(x))


class UNet(nn.Module):
    """A light U-Net: 4 down steps, 4 up steps, widths double each step."""

    def __init__(self, cin: int, cout: int, width: int = 16, depth: int = 4):
        super().__init__()
        chans = [width * (2**i) for i in range(depth + 1)]
        self.stem = nn.Sequential(nn.Conv2d(cin, chans[0], 3, 1, 1), nn.SiLU(inplace=True))
        self.down = nn.ModuleList(Block(chans[i], chans[i + 1], 2) for i in range(depth))
        self.mid = Block(chans[-1], chans[-1])
        self.up = nn.ModuleList(Block(chans[i + 1] + chans[i], chans[i]) for i in reversed(range(depth)))
        self.head = nn.Conv2d(chans[0], cout, 1)
        self.chans = chans

    def features(self, x):
        skips = [self.stem(x)]
        for d in self.down:
            skips.append(d(skips[-1]))
        return skips

    def forward(self, x):
        skips = self.features(x)
        y = self.mid(skips.pop())
        for up in self.up:
            s = skips.pop()
            y = F.interpolate(y, size=s.shape[-2:], mode="bilinear", align_corners=False)
            y = up(torch.cat([y, s], 1))
        return self.head(y)


def count_params(m: nn.Module) -> int:
    return sum(p.numel() for p in m.parameters())
