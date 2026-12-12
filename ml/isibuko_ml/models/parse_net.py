"""IsibukoParse: ISIBUKO's own human parser (hair, face, skin, clothes).

This is the shared human-understanding foundation that every fitting module
reads. It is small on purpose so it can run every frame in the browser.
"""

from __future__ import annotations

from torch import nn

from isibuko_ml import labels as L
from isibuko_ml.models.blocks import UNet


class IsibukoParse(nn.Module):
    def __init__(self, width: int = 16, depth: int = 4, num_classes: int = L.NUM_CLASSES):
        super().__init__()
        self.net = UNet(3, num_classes, width, depth)

    def forward(self, rgb):
        """rgb in [0, 1], shape (N, 3, H, W). Returns class logits (N, C, H, W)."""
        return self.net(rgb * 2 - 1)
