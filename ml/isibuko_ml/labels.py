"""Shared label ids for ISIBUKO's human-understanding foundation.

The ids match the MediaPipe Selfie Multiclass teacher (Apache-2.0), so its
pseudo-labels can be used directly. ISIBUKO's own parser predicts the same set.
"""

BACKGROUND = 0
HAIR = 1
BODY_SKIN = 2
FACE_SKIN = 3
CLOTHES = 4
OTHERS = 5  # accessories: glasses, jewellery, hats, bags

NAMES = ["background", "hair", "body_skin", "face_skin", "clothes", "others"]
NUM_CLASSES = len(NAMES)

# A fixed colour per class for sample pictures (RGB).
PALETTE = [
    (20, 20, 20),
    (214, 120, 40),
    (233, 190, 160),
    (250, 220, 120),
    (60, 120, 220),
    (160, 80, 200),
]
