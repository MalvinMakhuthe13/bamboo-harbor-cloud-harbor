"""IsibukoFit: one fitting module per category (clothes, wig, ...).

The app first places a product roughly with body and face landmarks (the
existing engine already does this). IsibukoFit then:

1. predicts a dense flow that bends the roughly placed product onto the body,
2. paints the final pixels inside the edit region only,

and copies every pixel outside that region from the camera frame. Because the
face and the real hairline sit outside the region by construction, they can
never be changed: that is how identity and hairline are preserved.
"""

from __future__ import annotations

import torch
from torch import nn
import torch.nn.functional as F

from isibuko_ml.models.blocks import UNet


def warp(img, flow):
    """Sample img at (identity + flow). flow is in normalised [-1, 1] units."""
    n, _, h, w = img.shape
    ys = torch.linspace(-1, 1, h, device=img.device, dtype=img.dtype)
    xs = torch.linspace(-1, 1, w, device=img.device, dtype=img.dtype)
    gy, gx = torch.meshgrid(ys, xs, indexing="ij")
    grid = torch.stack([gx, gy], -1).unsqueeze(0).expand(n, h, w, 2)
    grid = grid + flow.permute(0, 2, 3, 1)
    return F.grid_sample(img, grid, mode="bilinear", padding_mode="border", align_corners=True)


class IsibukoFit(nn.Module):
    """Inputs (all in [0, 1], shape N x C x H x W):

    agnostic : camera frame with the edit region greyed out (3)
    region   : where the product may be drawn (1)
    keep     : pixels that must never change, e.g. face and hairline (1)
    product  : product roughly placed over the body, grey elsewhere (3)
    """

    def __init__(self, width: int = 16, depth: int = 4, flow_scale: int = 4, max_flow: float = 0.25):
        super().__init__()
        self.flow_scale = flow_scale
        self.max_flow = max_flow
        self.flow_net = UNet(8, 2, width, depth - 1)
        self.paint_net = UNet(8, 4, width, depth)
        nn.init.zeros_(self.flow_net.head.weight)
        nn.init.zeros_(self.flow_net.head.bias)

    def forward(self, agnostic, region, keep, product):
        x = torch.cat([agnostic * 2 - 1, region, keep, product * 2 - 1], 1)
        small = F.avg_pool2d(x, self.flow_scale)
        flow = torch.tanh(self.flow_net(small)) * self.max_flow
        flow = F.interpolate(flow, size=x.shape[-2:], mode="bilinear", align_corners=False)
        warped = warp(product, flow)

        y = self.paint_net(torch.cat([agnostic * 2 - 1, region, keep, warped * 2 - 1], 1))
        rgb = torch.sigmoid(y[:, :3])
        alpha = torch.sigmoid(y[:, 3:4])  # how much of the warped product to use as is
        painted = alpha * warped + (1 - alpha) * rgb
        edit = region * (1 - keep)
        out = agnostic * (1 - edit) + painted * edit
        return {"out": out, "warped": warped, "flow": flow, "alpha": alpha}
