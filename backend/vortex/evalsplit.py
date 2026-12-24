"""Three-way split of the labelled set by source photo.

train: used only to train Vortex TraceNet
calib: used only to fit the fusion weights and every threshold
test:  used only to measure the error rates that the app reports

Splitting by source photo keeps every version of a scene (genuine, each
generator, each saving condition) in one split, so no test image shares a scene
with anything the models or thresholds were fitted on."""
import hashlib


def split_of(photo_id: str) -> str:
    h = int(hashlib.sha256(photo_id.encode()).hexdigest(), 16) % 10
    return "train" if h < 4 else ("calib" if h < 7 else "test")
