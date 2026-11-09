"""Runs driven by an administrator's page, step by step (A17 step 4, ADR 0031): the record's checks
on the server, a scan's pages handed to the page and its OCR text taken back, the draft card. The
AI is a stand-in here (no real requests); the map's data must be published (data/public).
"""

import copy
import io
import json
import secrets
from pathlib import Path

import pytest
from ghostwatch_api.projects import data_source
from ghostwatch_core.documents.fetch import Unavailable
from PIL import Image

SAMPLE = json.loads(
    (Path(__file__).parents[3] / "packages/core/tests/dpwh_sample.json").read_text("utf-8")
)
NOA_TEXT = """NOTICE OF AWARD
Contract ID No.: {id}
Contract Name: FLOOD CONTROL ALONG A RIVER, LIBUNGAN
Location of the Contract : Gumaga, Libungan, Cotabato
SAMPLE BUILDERS
at the total contract price of P 12,345,678.90"""


def have_map_data() -> bool:
    try:
        return Path(data_source()).exists() or data_source().startswith("http")
    except FileNotFoundError:
        return False


pytestmark = pytest.mark.skipif(not have_map_data(), reason="needs the map's published data")


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


class FakeChain:
    """The AI, as a stand-in: reads the contract amount and raises one of its own flags."""

    def ask(self, system: str, user: str):
        return {
            "contract_amount": {"value": 12345678.9, "quote": "P 12,345,678.90"},
            "province": {"value": "Cotabato", "quote": "Location of the Contract : Gumaga, Libungan, Cotabato"},
            "problems": [
                {"code": "doc_wrong_type", "explanation": "It is a notice of award.",
                 "quote": "NOTICE OF AWARD"},
            ],
        }, "fake/model"  # fmt: skip


class NoFetching:
    def get(self, document):
        raise Unavailable("not fetched in tests")


def scan_pdf() -> bytes:
    out = io.BytesIO()
    pages = [Image.new("RGB", (850, 1100), (255, 255, 255)) for _ in range(2)]
    pages[0].save(out, "PDF", save_all=True, append_images=pages[1:])
    return out.getvalue()


def drive(client, headers, run_id: int, ocr) -> list[dict]:
    """What the admin's page does: ask for the next step, do it, until the run is done."""
    seen = []
    step = client.get(f"/staff/runs/{run_id}/next", headers=headers).json()
    while step.get("step") not in ("done", "stopped"):
        seen.append(step)
        base = f"/staff/runs/{run_id}"
        if step["step"] == "record":
            response = client.post(f"{base}/record", headers=headers)
        elif step["step"] == "document":
            response = client.post(f"{base}/documents/{step['doc_type']}", headers=headers)
        elif step["step"] == "read_pages":
            pages = []
            for k in range(step["pages"]):
                picture = client.get(
                    f"{base}/documents/{step['doc_type']}/pages/{k}", headers=headers
                )
                assert picture.headers["content-type"] == "image/png"
                pages.append(ocr(k))
            response = client.post(
                f"{base}/documents/{step['doc_type']}/text", headers=headers, json={"pages": pages}
            )
        else:
            response = client.post(f"{base}/finish", headers=headers)
        assert response.status_code == 200, response.text
        step = response.json()
    return seen


def test_an_imported_scan_is_read_by_the_page_and_the_run_drafts_the_card(client, accounts, app):
    app.state.runner.chain = FakeChain()
    admin = as_(accounts, "administrator")
    fresh = f"T{secrets.token_hex(3).upper()}"
    data = copy.deepcopy(SAMPLE)
    data["data"]["contractId"] = fresh
    files = [("file", ("x.json", json.dumps(data).encode(), "application/json"))]
    assert client.post("/staff/projects/import", headers=admin, files=files).status_code == 200
    # Its links are on www.dpwh.gov.ph: an administrator uploads the notice of award instead.
    pdf = {"file": ("noa.pdf", scan_pdf(), "application/pdf")}
    url = f"/staff/projects/{fresh}/documents/notice_of_award"
    assert client.post(url, headers=admin, files=pdf).status_code == 200
    assert client.post(
        "/staff/projects/run", headers=admin, json={"contract_ids": [fresh]}
    ).json() == {"queued": 1}

    taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    while taken and taken["contract_id"] != fresh:  # an older run first: drive it out of the way
        drive(client, admin, taken["run_id"], lambda k: "")
        taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    assert taken["contract_id"] == fresh
    steps = drive(
        client, admin, taken["run_id"], lambda k: NOA_TEXT.format(id=fresh) if k == 0 else ""
    )
    assert [s["step"] for s in steps] == [
        "record", "document", "document", "read_pages", "document", "document", "finish",
    ]  # fmt: skip

    opened = client.get(f"/staff/projects/{fresh}", headers=admin).json()
    assert opened["state"] == "draft"
    names = [s["name"] for s in opened["run"]["steps"]]
    assert names[:4] == [
        "Read the record",
        "Build the record",
        "Place the sites",
        "Check the record",
    ]
    assert names[-1] == "Prepare the card"
    placed = next(s for s in opened["run"]["steps"] if s["name"] == "Place the sites")
    assert placed["summary"] == "1 component: 1 in a barangay"

    documents = {d["doc_type"]: d for d in opened["draft"]["documents"]}
    noa = documents["notice_of_award"]
    assert noa["status"] == "read" and noa["text_source"] == "ocr"
    assert noa["read_from"] == "the PDF an administrator uploaded"
    assert [f["code"] for f in noa["red_flags"]] == ["doc_wrong_type"]
    assert documents["contract_agreement"]["status"] == "not_fetched"
    entry = opened["draft"]["entry"]
    assert entry["record"]["contract_id"] == fresh
    # Placed as the batch ledger places it (barangay and Libungan, by PSA code).
    assert entry["sites"][0]["barangay"] == "1204705013"
    assert entry["sites"][0]["municipality"] == "1204705000"


def test_a_project_on_the_map_is_read_as_the_map_has_it(client, accounts, app, db):
    app.state.runner.chain = FakeChain()
    app.state.runner.fetcher = NoFetching()
    admin = as_(accounts, "administrator")
    db.rpc(
        "load_known_projects",
        {"p_rows": [{"contract_id": "24MC0100", "fingerprint": "x"}], "p_snapshot_id": "test"},
    )
    client.post("/staff/projects/add", headers=admin, json={"contract_ids": ["24MC0100"]})
    assert client.post(
        "/staff/projects/run", headers=admin, json={"contract_ids": ["24MC0100"]}
    ).json() == {"queued": 1}
    taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    while taken and taken["contract_id"] != "24MC0100":
        drive(client, admin, taken["run_id"], lambda k: "")
        taken = client.post("/staff/runs/take", headers=admin).json()["run"]
    drive(client, admin, taken["run_id"], lambda k: "")

    opened = client.get("/staff/projects/24MC0100", headers=admin).json()
    first = opened["run"]["steps"][0]
    assert first["summary"].startswith(
        "As the map has it (ledger v2, checked when it was built: 6 red flags"
    )
    assert opened["draft"]["entry"]["row"]["red_flags"] == ["location_mismatch"]
    assert {d["status"] for d in opened["draft"]["documents"]} == {"unreadable"}


def test_only_administrators_drive_runs(client, accounts):
    staff = as_(accounts, "investigator")
    assert client.post("/staff/runs/take", headers=staff).status_code == 403
    assert client.get("/staff/runs/1/next", headers=staff).status_code == 403
