"""MediaPipe face mesh on CPU with OpenCV only (no TensorFlow, no GPU).

The same 468 landmarks the ISIBUKO mirror gets from MediaPipe in the browser, so placement
learned here applies one-to-one in the app.

Models (MIT-licensed copies of Google's MediaPipe models, from patlevin/face-detection-tflite):
  models/face_detection_full_range.tflite  - finds faces, near or far
  models/face_landmark.tflite              - 468-point face mesh
"""
from __future__ import annotations

import math
import os

import cv2
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
_det = None
_mesh = None


def _nets():
    global _det, _mesh
    if _det is None:
        kw = {"engine": cv2.dnn.ENGINE_CLASSIC} if hasattr(cv2.dnn, "ENGINE_CLASSIC") else {}
        _det = cv2.dnn.readNetFromTFLite(os.path.join(HERE, "models", "face_detection_full_range.tflite"), **kw)
        _mesh = cv2.dnn.readNetFromTFLite(os.path.join(HERE, "models", "face_landmark.tflite"), **kw)
    return _det, _mesh


def _anchors_full_range():
    # MediaPipe full-range face detector: 192x192 input, one layer at stride 4, one anchor per cell.
    n = 192 // 4
    a = [((x + 0.5) / n, (y + 0.5) / n) for y in range(n) for x in range(n)]
    return np.array(a, dtype=np.float32)


_ANCHORS = None


def detect(rgb: np.ndarray, min_score: float = 0.5):
    """Best face as (cx, cy, w, h) in pixels plus eye points, or None."""
    global _ANCHORS
    det, _ = _nets()
    h, w = rgb.shape[:2]
    # Letterbox to a square so the face keeps its shape.
    s = max(h, w)
    pad = np.zeros((s, s, 3), dtype=np.uint8)
    pad[:h, :w] = rgb
    inp = cv2.resize(pad, (192, 192)).astype(np.float32) / 127.5 - 1.0
    det.setInput(inp.transpose(2, 0, 1)[None])
    reg, cls = det.forward(["reshaped_regressor_face_4", "reshaped_classifier_face_4"])
    reg = reg.reshape(-1, 16)
    cls = cls.reshape(-1)
    if _ANCHORS is None:
        _ANCHORS = _anchors_full_range()
    score = 1 / (1 + np.exp(-np.clip(cls, -100, 100)))
    i = int(np.argmax(score))
    if score[i] < min_score:
        return None
    ax, ay = _ANCHORS[i]
    r = reg[i] / 192.0
    cx, cy, bw, bh = (ax + r[0]) * s, (ay + r[1]) * s, r[2] * s, r[3] * s
    eye_r = ((ax + r[4]) * s, (ay + r[5]) * s)
    eye_l = ((ax + r[6]) * s, (ay + r[7]) * s)
    return {"box": (cx, cy, bw, bh), "eyes": (eye_r, eye_l), "score": float(score[i])}


def _mesh_in(rgb, cx, cy, size, angle):
    """Run the 468-point mesh on a rotated square crop; return landmarks in image pixels."""
    _, mesh = _nets()
    M = cv2.getRotationMatrix2D((cx, cy), math.degrees(angle), 192.0 / size)
    M[0, 2] += 96 - cx
    M[1, 2] += 96 - cy
    crop = cv2.warpAffine(rgb, M, (192, 192), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
    mesh.setInput((crop.astype(np.float32) / 255.0).transpose(2, 0, 1)[None])
    pts, flag = mesh.forward(["conv2d_20", "conv2d_30"])
    pts = pts.reshape(468, 3)
    flag = float(flag.reshape(-1)[0])
    Minv = cv2.invertAffineTransform(M)
    xy = np.c_[pts[:, :2], np.ones(468)] @ Minv.T
    return xy, float(1 / (1 + math.exp(-flag)))


def landmarks(rgb: np.ndarray):
    """468 face landmarks (x, y pixels) for the most prominent face, or None."""
    d = detect(rgb)
    if d is None:
        return None
    cx, cy, bw, bh = d["box"]
    (rx, ry), (lx, ly) = d["eyes"]
    angle = math.atan2(ry - ly, rx - lx)
    angle = angle - math.pi if abs(angle) > math.pi / 2 else angle
    size = max(bw, bh) * 1.6
    xy, conf = _mesh_in(rgb, cx, cy, size, angle)
    # Second pass on a crop made from the mesh itself (tighter, better aligned).
    for _ in range(2):
        x0, y0 = xy.min(0)
        x1, y1 = xy.max(0)
        cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
        size = max(x1 - x0, y1 - y0) * 1.45
        e_r = xy[263]
        e_l = xy[33]
        angle = math.atan2(e_r[1] - e_l[1], e_r[0] - e_l[0])
        xy, conf = _mesh_in(rgb, cx, cy, size, angle)
    return {"points": xy, "confidence": conf}


if __name__ == "__main__":
    import sys

    img = cv2.cvtColor(cv2.imread(sys.argv[1]), cv2.COLOR_BGR2RGB)
    out = landmarks(img)
    if out is None:
        print("no face")
    else:
        p = out["points"]
        print("confidence", round(out["confidence"], 3))
        for k in (10, 152, 234, 454, 33, 263):
            print(k, [round(float(v), 1) for v in p[k]])
