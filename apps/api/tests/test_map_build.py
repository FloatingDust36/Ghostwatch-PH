"""The build that folds published projects into the map's files, from the admin screen's button
(A19, ADR 0081), against the test schema and its `map-test` bucket."""

import datetime as dt
import json

import numpy as np
import pytest
from ghostwatch_api.map_build import read_overlay
from ghostwatch_core import mapformat as fmt

PLACES = {
    "regions": [{"psgc": "R1"}],
    "provinces": [{"psgc": "P1", "region": 0}],
    "municipalities": [{"psgc": "M1", "province": 0}],
    "country": {},
}
NAMES = ["P00000", "P00001", "P00002"]


def entry_of(contract_id: str, flags: list[str], sites: int) -> dict:
    return {
        "format": 1,
        "record": {
            "contract_id": contract_id,
            "description": f"The {contract_id}",
            "sites": [{}] * sites,
            "bidders": [],
            "red_flags": [{"code": c} for c in flags],
        },
        "row": {
            "award": 5000.0,
            "red_flags": flags,
            "band": 1 if flags else 0,
            "category_group": "Roads",
            "status": "Completed",
        },
        "sites": [
            {
                "lng": 120.5 + k, "lat": 14.5, "water": 0, "barangay": None,
                "municipality": "M1", "province": "P1", "region": "R1",
            }
            for k in range(sites)
        ],
    }  # fmt: skip


@pytest.fixture(autouse=True)
def nothing_built(db):
    """Each test starts with no build, no builds' rows, and none of these projects published."""
    overlay = read_overlay(db)
    if overlay:
        db.remove("map-test", [*overlay["files"], "overlay.json"])
    for table, filter_ in (("map_builds", "id=gt.0"), ("projects", "contract_id=like.P0000*")):
        db.client.delete(
            f"{db.url}/rest/v1/{table}?{filter_}", headers={"Content-Profile": "test"}
        ).raise_for_status()


@pytest.fixture
def base(tmp_path):
    """The map's files as the site holds them: three projects, one site each."""
    count = len(NAMES)
    fmt.write(
        fmt.Snapshot(
            snapshot_id="v0",
            generated_at="2026-01-01T00:00:00+00:00",
            sources=[],
            regions=["R1"],
            projects={
                "award": np.full(count, 1.0, np.float32),
                "red_flags": np.zeros(count, np.uint32),
                "band": np.zeros(count, np.uint8),
                "category_group": np.zeros(count, np.uint8),
                "status": np.zeros(count, np.uint8),
            },
            sites={
                "lng": np.full(count, 120.0, np.float32),
                "lat": np.full(count, 14.0, np.float32),
                "project": np.arange(count, dtype=np.uint32),
                "barangay": np.full(count, fmt.NO_BARANGAY, np.uint16),
                "municipality": np.zeros(count, np.uint16),
                "province": np.zeros(count, np.uint8),
                "region": np.zeros(count, np.uint8),
                "water": np.zeros(count, np.uint8),
            },
            records=[{"contract_id": n, "description": "old"} for n in NAMES],
            places=PLACES,
            barangays=[],
        ),
        tmp_path / "files",
    )

    def read(path: str) -> bytes:
        try:
            return (tmp_path / "files" / path).read_bytes()
        except FileNotFoundError:
            raise FileNotFoundError(path) from None

    return read


def publish(db, contract_id: str, position: int, entry: dict, after_a_build: bool = False):
    """Publish a project. The time is this computer's, a little off the database's, so it is put
    well before a build (that has not run yet) or well after one that has."""
    shift = dt.timedelta(seconds=30)
    now = (dt.datetime.now(dt.UTC) + (shift if after_a_build else -shift)).isoformat()
    db.client.post(
        f"{db.url}/rest/v1/projects",
        json=[
            {
                "contract_id": contract_id,
                "position": position,
                "source": "dpwh",
                "fingerprint": "f",
                "retrieved_at": now,
                "published_at": now,
                "published_fingerprint": "f",
                "published_retrieved_at": now,
                "published_entry": entry,
            }
        ],
        headers={"Content-Profile": "test", "Prefer": "resolution=merge-duplicates,return=minimal"},
    ).raise_for_status()


@pytest.fixture(autouse=True)
def scheduler_secret(monkeypatch):
    monkeypatch.setenv("GHOSTWATCH_SCHEDULER_SECRET", "right")


def build_now(client):
    """The daily call, as Supabase's scheduler makes it."""
    return client.post("/internal/map-build", headers={"X-Scheduler-Secret": "right"})


def test_a_build_folds_the_published_projects_into_files_the_page_reads_first(
    client, accounts, db, app, base
):
    admin = {"Authorization": f"Bearer {accounts['tokens']['administrator']}"}
    app.state.map_base_read = base
    assert read_overlay(db) is None
    publish(db, "P00001", 1, entry_of("P00001", ["no_photos"], 2))
    publish(db, "P00003", 3, entry_of("P00003", [], 1))

    state = client.get("/staff/map/build", headers=admin).json()
    assert state["waiting"] == 2 and state["built_at"] is None
    assert build_now(client).json()["started"] is True

    state = client.get("/staff/map/build", headers=admin).json()
    assert state["waiting"] == 0 and state["built_at"]
    assert state["latest"]["state"] == "done" and state["latest"]["changed"] == 2
    overlay = read_overlay(db)
    assert "ids.txt" in overlay["files"] and "details/0000.json" in overlay["files"]
    assert "places.json" not in overlay["files"]  # the places are never rewritten
    assert db.download("map-test", "ids.txt").decode().split() == [*NAMES, "P00003"]
    manifest = json.loads(db.download("map-test", "manifest.json"))
    assert manifest["counts"]["projects"] == 4 and manifest["counts"]["sites"] == 5

    # The point values are saved as columns, and the sites with them.
    row = db.select("projects", {"contract_id": "eq.P00001", "select": "red_flags,band"})[0]
    assert row["red_flags"] == fmt.red_flag_bits(["no_photos"]) and row["band"] == 1
    assert len(db.select("project_sites", {"contract_id": "eq.P00001"})) == 2

    # Nothing waits, so another build changes nothing; one more published project is the only one.
    assert build_now(client).json() == {"started": False, "why": "nothing waits"}
    publish(db, "P00002", 2, entry_of("P00002", [], 1), after_a_build=True)
    assert client.get("/staff/map/build", headers=admin).json()["waiting"] == 1
    assert build_now(client).json()["started"] is True
    assert client.get("/staff/map/build", headers=admin).json()["latest"]["changed"] == 1
    assert json.loads(db.download("map-test", "manifest.json"))["counts"]["sites"] == 5


def test_a_build_that_fails_says_why_and_the_next_can_start(client, accounts, db, app, base):
    admin = {"Authorization": f"Bearer {accounts['tokens']['administrator']}"}

    def unreachable(path: str) -> bytes:
        raise RuntimeError("the site did not answer")

    app.state.map_base_read = unreachable
    publish(db, "P00001", 1, entry_of("P00001", [], 1))
    assert build_now(client).json()["started"] is True
    latest = client.get("/staff/map/build", headers=admin).json()["latest"]
    assert latest["state"] == "failed" and "did not answer" in latest["error"]
    assert read_overlay(db) is None
    app.state.map_base_read = base
    assert build_now(client).json()["started"] is True
    assert client.get("/staff/map/build", headers=admin).json()["latest"]["state"] == "done"


def test_only_an_administrator_reads_the_state_of_the_build(client, accounts):
    reviewer = {"Authorization": f"Bearer {accounts['tokens']['reviewer']}"}
    assert client.get("/staff/map/build", headers=reviewer).status_code == 403
    assert client.get("/staff/map/build").status_code == 401
    assert client.post("/staff/map/build", headers=reviewer).status_code == 405  # no manual build


def test_the_daily_call_builds_only_with_the_secret_and_only_when_something_waits(
    client, db, app, base, monkeypatch
):
    app.state.map_base_read = base

    def daily(secret: str | None):
        headers = {} if secret is None else {"X-Scheduler-Secret": secret}
        return client.post("/internal/map-build", headers=headers)

    monkeypatch.delenv("GHOSTWATCH_SCHEDULER_SECRET")
    assert daily("anything").status_code == 403  # no secret is set: nothing is allowed
    monkeypatch.setenv("GHOSTWATCH_SCHEDULER_SECRET", "right")
    assert daily(None).status_code == 403
    assert daily("wrong").status_code == 403
    assert read_overlay(db) is None

    answer = daily("right")
    assert answer.status_code == 202 and answer.json() == {"started": False, "why": "nothing waits"}
    assert read_overlay(db) is None

    publish(db, "P00001", 1, entry_of("P00001", ["no_photos"], 2))
    answer = daily("right")
    assert answer.status_code == 202 and answer.json()["started"] is True
    assert read_overlay(db)["built_at"]
    audit = db.select("audit_log", {"action": "eq.build_map", "order": "id.desc", "limit": "1"})
    assert audit[0]["actor"] is None and audit[0]["details"]["scheduled"] is True
    assert daily("right").json() == {"started": False, "why": "nothing waits"}
