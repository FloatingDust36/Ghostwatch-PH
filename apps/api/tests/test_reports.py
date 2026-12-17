"""Sending and tracking reports.

Project IDs are real ones from the ledger; the report texts are what a citizen might write.
"""

import io

import httpx
from ghostwatch_api import codes, photos
from ghostwatch_api.app import ORIGINALS
from ghostwatch_api.settings import settings
from PIL import Image

# 24MC0100: components labelled Capiz, pinned in Matalam, Cotabato (brgy. New Alimodian).
REPORT = {
    "body": "The rainwater collector listed here is not at the barangay hall; nothing was built.",
    "latitude": "7.2546",
    "longitude": "124.99802",
    "place_name": "Brgy. New Alimodian, Matalam, Cotabato",
    "contract_id": "24mc0100",
}


def phone_photo() -> bytes:
    """A JPEG as a phone writes it: GPS coordinates in its metadata, taken sideways (orientation 6)."""
    image = Image.new("RGB", (40, 20), (200, 120, 40))
    exif = Image.Exif()
    exif[0x0112] = 6  # rotate 90° to show upright
    exif[0x8825] = {1: "N", 2: (7.0, 15.0, 16.0), 3: "E", 4: (124.0, 59.0, 52.0)}  # GPS
    out = io.BytesIO()
    image.save(out, "JPEG", exif=exif)
    return out.getvalue()


def send(client, photos=(), **changes):
    files = [("photo", (f"p{n}.jpg", data, "image/jpeg")) for n, data in enumerate(photos)]
    return client.post("/reports", data={**REPORT, **changes}, files=files or None)


def test_a_report_is_saved_with_its_photo_cleaned_and_a_code_to_track_it(client, db, rows):
    response = send(client, photos=[phone_photo()])
    assert response.status_code == 201
    code = response.json()["code"]
    assert codes.CODE.match(code)
    # The reporter named the project (from its card), so it is the match, told at once.
    assert response.json()["match"]["contract_id"] == "24MC0100"

    tracked = client.get(f"/track/{code}").json()
    assert tracked["matched_contract_id"] == "24MC0100"
    assert tracked["status"] == "received"
    assert [h["status"] for h in tracked["history"]] == ["received"]
    assert tracked["published"] is None
    assert "body" not in tracked  # the original text never comes back

    [report] = rows("reports", f"code_hash=eq.{codes.code_hash(settings().code_pepper, code)}")
    assert report["contract_id"] == "24MC0100"
    assert "kind" not in report
    assert report["code_hash"] != code and code not in str(report)  # only the hash is stored
    [photo] = rows("report_photos", f"report_id=eq.{report['id']}")
    with Image.open(io.BytesIO(db.download(ORIGINALS, photo["storage_path"]))) as stored:
        assert not stored.getexif()  # no GPS, no orientation tag: nothing but pixels
        assert stored.size == (20, 40)  # turned upright as the phone meant


def test_a_code_can_be_typed_loosely_but_not_guessed(client):
    code = send(client).json()["code"]
    loose = code.lower().replace("-", " ").replace("0", "o").replace("1", "l")
    assert client.get(f"/track/{loose}").status_code == 200
    assert client.get(f"/track/{codes.new_code()}").status_code == 404
    assert client.get("/track/not-a-code").status_code == 404


def test_a_browser_checks_all_its_codes_at_once(client):
    sent = send(client).json()["code"]
    unknown = codes.new_code()
    answer = client.post("/track", json={"codes": [sent, unknown]})
    assert answer.status_code == 200
    first, second = answer.json()
    assert first["code"] == sent and first["report"]["status"] == "received"
    assert second == {"code": unknown, "report": None}
    # Typed loosely, repeated, or not a code at all: each is answered in the order given.
    loose = sent.lower().replace("-", " ")
    mixed = client.post("/track", json={"codes": [loose, "not-a-code", sent, loose]}).json()
    assert [m["code"] for m in mixed] == [loose, "not-a-code", sent, loose]
    assert [m["report"] is not None for m in mixed] == [True, False, True, True]
    assert client.post("/track", json={"codes": []}).json() == []
    too_many = client.post("/track", json={"codes": [sent] * 51})
    assert too_many.status_code == 422


def test_a_sixth_report_from_one_network_within_an_hour_is_refused(client, rows):
    before = len(rows("reports"))
    assert [send(client).status_code for _ in range(5)] == [201] * 5
    refused = send(client)
    assert refused.status_code == 429
    assert "try again later" in refused.json()["detail"]
    assert len(rows("reports")) == before + 5


def test_photos_have_no_count_limit_and_are_shrunk(client, db, rows):
    big = Image.new("RGB", (4000, 3000), (90, 140, 200))
    out = io.BytesIO()
    big.save(out, "PNG")
    response = send(client, photos=[phone_photo()] * 5 + [out.getvalue()])
    assert response.status_code == 201
    [report] = rows(
        "reports",
        f"code_hash=eq.{codes.code_hash(settings().code_pepper, response.json()['code'])}",
    )
    stored = rows("report_photos", f"report_id=eq.{report['id']}&order=position")
    assert len(stored) == 6
    with Image.open(io.BytesIO(db.download(ORIGINALS, stored[-1]["storage_path"]))) as photo:
        assert photo.format == "JPEG" and max(photo.size) == photos.LONG_SIDE


def test_photos_too_large_together_are_refused(client, rows, monkeypatch):
    monkeypatch.setattr(photos, "MAX_TOTAL_BYTES", len(phone_photo()) * 2)
    before = len(rows("reports"))
    refused = send(client, photos=[phone_photo()] * 3)
    assert refused.status_code == 422
    assert "too large together" in refused.json()["detail"]
    assert len(rows("reports")) == before


def test_what_cant_be_sent(client, rows):
    before = len(rows("reports"))
    assert send(client, body="Too short.").status_code == 422
    assert send(client, latitude="35.68", longitude="139.76").status_code == 422  # Tokyo
    assert send(client, contract_id="24MC0100; drop table").status_code == 422
    not_image = send(client, photos=[b"%PDF-1.7 not a photo"])
    assert not_image.status_code == 422
    assert not_image.json()["detail"] == "A photo couldn't be read as an image."
    assert len(rows("reports")) == before


def test_the_public_can_read_published_reports_only(db):
    public = {"apikey": settings().supabase_publishable_key, "Accept-Profile": "test"}
    for table in ("reports", "report_photos", "report_events", "staff", "audit_log"):
        assert httpx.get(f"{db.url}/rest/v1/{table}", headers=public).status_code == 401
    assert httpx.get(f"{db.url}/rest/v1/published_reports", headers=public).status_code == 200
    for function, arguments in (
        ("track_report", {"p_code_hash": "x"}),
        ("track_reports", {"p_code_hashes": ["x"]}),
    ):
        call = httpx.post(
            f"{db.url}/rest/v1/rpc/{function}",
            headers={**public, "Content-Profile": "test"},
            json=arguments,
        )
        assert call.status_code == 401
