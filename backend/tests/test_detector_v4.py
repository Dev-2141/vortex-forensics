"""Detector v4 file: two fitted groups of gradient-boosted trees, sane thresholds, cross-validated rates,
and the same file as the app's copy."""
import json
from pathlib import Path

import numpy as np

from vortex.checks.ai_models import detector_probability

ROOT = Path(__file__).resolve().parents[1]
SPEC = json.loads((ROOT / "vortex" / "detector_v4.json").read_text())


def test_detector_v4_groups_trees_and_thresholds():
    w = SPEC["weights"]
    assert set(w["groups"]) == {"camera", "shared"}
    assert (ROOT / "vortex" / "weights" / w["tracenet"]).exists()
    for g in w["groups"].values():
        assert g["model"] == "trees" and len(g["trees"]) > 10
        assert len(w["features"]) == len(g["mean"]) == len(g["scale"])
        for t in g["trees"]:
            n = len(t["f"])
            assert n == len(t["t"]) == len(t["l"]) == len(t["r"]) == len(t["leaf"]) == len(t["e"])
            inner = [i for i in range(n) if not t["leaf"][i]]
            assert all(0 <= t["f"][i] < len(w["features"]) and 0 < t["l"][i] < n and 0 < t["r"][i] < n for i in inner)
        assert 0 < g["t_low"] <= g["t_high"] < 1
        assert g["bpp_range"][0] < g["bpp_range"][1]


def test_tree_scores_are_probabilities_and_respond_to_the_features():
    rng = np.random.default_rng(0)
    for g in SPEC["weights"]["groups"].values():
        ps = [detector_probability(g, rng.normal(size=len(g["mean"])) * 2) for _ in range(200)]
        assert all(0 < p < 1 for p in ps)
        assert max(ps) - min(ps) > 0.3


def test_measured_by_cross_validation():
    m = SPEC["measured"]
    v = m["verdict"]
    assert "cross-validation" in m["protocol"]
    assert set(v["by_group"]) == {"camera", "shared"}
    assert 0 <= v["false_positive_rate"] <= 1 and 0.5 < v["auc"] <= 1
    assert v["fpr_95ci"][0] <= v["false_positive_rate"] <= v["fpr_95ci"][1]


def test_app_uses_the_same_detector_file():
    app = ROOT.parent / "frontend" / "src" / "lib" / "detector_v4.json"
    assert json.loads(app.read_text()) == SPEC
