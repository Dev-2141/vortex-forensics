import io

import numpy as np
from fastapi.testclient import TestClient
from PIL import Image

from conftest import jpeg_bytes, photo_like
from vortex import pipeline
from vortex.app import app

ALL_FAST = {"metadata", "watermark", "properties", "compression", "ela", "noise", "cfa", "frequency", "copymove"}


def _xmp_jpeg(rgb, source_type):
    xmp = (f'<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
           f'<rdf:Description xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" '
           f'Iptc4xmpExt:DigitalSourceType="http://cv.iptc.org/newscodes/digitalsourcetype/{source_type}"/>'
           f'</rdf:RDF></x:xmpmeta>').encode()
    buf = io.BytesIO()
    Image.fromarray(rgb).save(buf, "JPEG", quality=90, xmp=xmp)
    return buf.getvalue()


def test_ai_label_in_xmp_gives_declared_verdict():
    a = pipeline.analyze(_xmp_jpeg(photo_like(), "trainedAlgorithmicMedia"), "gen.jpg", only=ALL_FAST,
                         save_case=False)
    assert a.report["verdict"]["label"] == "ai_declared"
    assert any("trainedalgorithmicmedia" in r.lower() for r in a.report["verdict"]["reasons"])


def test_camera_make_model_reported():
    im = Image.fromarray(photo_like())
    ex = im.getexif()
    ex[0x010F] = "Google"
    ex[0x0110] = "Pixel 8 Pro"
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=92, exif=ex.tobytes())
    a = pipeline.analyze(buf.getvalue(), "p.jpg", only=ALL_FAST, save_case=False)
    assert a.report["device"] == "Google Pixel 8 Pro"


def test_copy_move_found():
    rgb = photo_like(512, 512, seed=5)
    rng = np.random.default_rng(2)
    patch = rng.integers(0, 255, (90, 90, 3), dtype=np.uint8)
    rgb[40:130, 40:130] = patch
    rgb[300:390, 280:370] = patch
    a = pipeline.analyze(jpeg_bytes(rgb, 95), "cm.jpg", only={"copymove"}, save_case=False)
    assert a.results["copymove"].status == "flag"


def test_undecodable_file_still_scanned():
    a = pipeline.analyze(b"MZ" + b"\x00" * 200, "evil.jpg", save_case=False)
    assert a.report["decodable"] is False
    assert a.report["threats"]["findings"]


def test_api_roundtrip(tmp_path, monkeypatch):
    monkeypatch.setattr(pipeline.config, "CASES_DIR", tmp_path)
    c = TestClient(app)
    assert c.get("/api/v1/health").json()["status"] == "ok"
    assert c.get("/api/v1/checks").status_code == 200
    r = c.post("/api/v1/analyze?deep=false", files={"file": ("x.jpg", jpeg_bytes(photo_like()), "image/jpeg")})
    assert r.status_code == 200, r.text
    rep = r.json()
    assert rep["file"]["sha256"] and rep["checks"]
    name = rep["maps"][0]
    png = c.get(f"/api/v1/analyses/{rep['id']}/maps/{name}.png")
    assert png.status_code == 200 and png.content[:4] == b"\x89PNG"
    cust = c.get(f"/api/v1/analyses/{rep['id']}/custody").json()
    assert cust["verification"]["valid"] and len(cust["entries"]) == 2
    assert c.get("/api/v1/analyses/../../etc/maps/x.png").status_code == 404
