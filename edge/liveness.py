"""Is this a real face, or a photo or screen held up to the camera? Two small MiniFASNet models look at the face and
what is around it. From minivision-ai/Silent-Face-Anti-Spoofing, ONNX files by yakhyo/face-anti-spoofing (both Apache 2.0).
It stops most photos and phone videos, not every one: a real lock needs a test at the gate first (agent.py check)."""
from pathlib import Path
import cv2
import numpy as np

MODELS = Path(__file__).parent / "models"


def crop(img, box, scale, size=80):
    """The face with its surroundings, moved (not cut) at the edges of the picture, as the models were trained."""
    H, W = img.shape[:2]
    x, y, w, h = (float(v) for v in box)
    s = min((H - 1) / h, (W - 1) / w, scale)
    nw, nh = w * s, h * s
    left = min(max(x + w / 2 - nw / 2, 0), W - 1 - nw)
    top = min(max(y + h / 2 - nh / 2, 0), H - 1 - nh)
    left, top = max(left, 0), max(top, 0)
    return cv2.resize(img[int(top):int(top + nh) + 1, int(left):int(left + nw) + 1], (size, size))


class Liveness:
    def __init__(self):
        self.nets = [(cv2.dnn.readNetFromONNX(str(MODELS / f)), scale) for f, scale in (("antispoof_minifasnet_v2.onnx", 2.7), ("antispoof_minifasnet_v1se.onnx", 4.0))]

    def score(self, img, face):
        """0 = surely a photo or screen, 1 = surely a real face."""
        total = 0.0
        for net, scale in self.nets:
            net.setInput(crop(img, face[:4], scale).astype(np.float32).transpose(2, 0, 1)[None])
            z = net.forward().flatten().astype(np.float64)
            e = np.exp(z - z.max())
            total += e[1] / e.sum()  # class 1 is "real"
        return float(total / len(self.nets))
