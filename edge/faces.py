"""Face detection (YuNet) and embedding (SFace)."""
from pathlib import Path
import cv2
import numpy as np

MODELS = Path(__file__).parent / "models"
# Distance from the size of the face: an average adult face, and a camera that sees about 65 degrees wide.
# `agent.py calibrate` measures the real value for a camera. Faces differ, so expect about 15% either way.
FACE_H, FACE_W, FOCAL = 0.20, 0.145, 0.785


def distance(face, shape, focal=FOCAL):
    """Metres between the camera and a detected face. Uses the height, which changes least when the head turns."""
    return focal * max(shape[:2]) * FACE_H / max(float(face[3]), 1.0)


def reach(shape, min_face, focal=FOCAL):
    """Metres up to which this camera shows a face large enough to recognise."""
    return focal * max(shape[:2]) * FACE_W / min_face


SURE, ENROL_SURE = 0.85, 0.6  # how certain the finder must be: at the gate, and in a photo a person took on purpose


class Faces:
    def __init__(self, min_face=90):
        self.min_face = min_face
        self.det = cv2.FaceDetectorYN.create(str(MODELS / "face_detection_yunet_2023mar.onnx"), "", (320, 320), SURE)
        self.rec = cv2.FaceRecognizerSF.create(str(MODELS / "face_recognition_sface_2021dec.onnx"), "")

    def detect(self, img):
        """All faces, largest first. Big frames are scaled down for speed; boxes are in original pixels."""
        h, w = img.shape[:2]
        s = min(1.0, 960 / max(h, w))
        small = cv2.resize(img, (round(w * s), round(h * s))) if s < 1 else img
        self.det.setInputSize((small.shape[1], small.shape[0]))
        found = self.det.detect(small)[1]
        if found is None:
            return []
        found = found.copy()
        found[:, :14] /= s
        return sorted(found, key=lambda f: -f[2] * f[3])

    def embed(self, img, face):
        v = self.rec.feature(self.rec.alignCrop(img, face)).flatten().astype(np.float32)
        return v / np.linalg.norm(v)

    def largest(self, img, min_face=None):
        faces = self.detect(img)
        need = self.min_face if min_face is None else min_face
        return self.embed(img, faces[0]) if faces and min(faces[0][2], faces[0][3]) >= need else None

    def enrol(self, img, min_face=40):
        """The face in a saved photo. A side photo is harder to find, so look again less strictly when nothing was found."""
        v = self.largest(img, min_face)
        if v is None:
            self.det.setScoreThreshold(ENROL_SURE)
            try:
                v = self.largest(img, min_face)
            finally:
                self.det.setScoreThreshold(SURE)
        return v


def decode(data):
    return cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)


def match(vec, ids, mat, threshold):
    """Best person id and score, or (None, score) when nobody is close enough."""
    if not len(ids):
        return None, 0.0
    scores = mat @ vec
    i = int(np.argmax(scores))
    return (ids[i] if scores[i] >= threshold else None), float(scores[i])
