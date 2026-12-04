"""The published map files (data/public/vN/) against the ledger snapshot they came from
(spec A13-real-data, criteria 1–4). Run `python -m ghostwatch_pipeline.publish` first."""

import gzip
import json

import duckdb
import numpy as np
import pytest
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PUBLIC, SNAPSHOTS
from ghostwatch_pipeline.publish import format as fmt

numbered = [p for p in SNAPSHOTS.glob("v*") if p.is_dir() and p.name[1:].isdigit()]
LEDGER = max(numbered, key=lambda p: int(p.name[1:]), default=None)
OUT = PUBLIC / LEDGER.name if LEDGER else None
pytestmark = pytest.mark.skipif(
    OUT is None or not (OUT / "manifest.json").exists(), reason="latest snapshot not published"
)


@pytest.fixture(scope="module")
def con():
    con = duckdb.connect()
    for table in ("projects", "components"):
        con.execute(
            f"create view {table} as select * from '{(LEDGER / f'{table}.parquet').as_posix()}'"
        )
    return con


@pytest.fixture(scope="module")
def manifest() -> dict:
    return json.loads((OUT / "manifest.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def sites() -> dict:
    return fmt.read_table(OUT, "sites")


@pytest.fixture(scope="module")
def projects() -> dict:
    return fmt.read_table(OUT, "projects")


@pytest.fixture(scope="module")
def places() -> dict:
    return json.loads((OUT / "places.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def barangays() -> list:
    return json.loads((OUT / "barangays.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def ids() -> list[str]:
    return (OUT / "ids.txt").read_text(encoding="utf-8").splitlines()


def test_counts_match_the_ledger(con, manifest):  # 1
    pinned = con.execute(
        "select count(distinct contract_id) from components where latitude is not null "
        "and longitude is not null"
    ).fetchone()[0]
    assert manifest["format_version"] == 4
    assert manifest["snapshot_id"] == LEDGER.name
    assert manifest["counts"] == {
        "projects": 248_421,
        "sites": 284_202,
        "mapped": pinned,
        "unmapped": 248_421 - pinned,
    }
    # The published files may be older than the newest red flags: theirs lead the list, in order.
    listed = manifest["lookups"]["red_flags"]
    assert listed == fmt.RED_FLAGS[: len(listed)] and len(listed) >= 10
    assert manifest["sources"][0]["license"] == "CC0-1.0"


def test_every_site_is_its_ledger_component(con, sites, ids, places, barangays):  # 2
    rows = con.execute(
        "select contract_id, longitude, latitude, psgc_barangay, psgc_municipality, "
        "psgc_province, psgc_region from components order by contract_id, position"
    ).fetchall()
    assert len(rows) == len(sites["project"])
    assert [ids[p] for p in sites["project"]] == [r[0] for r in rows]
    lng = np.array([np.nan if r[1] is None else r[1] for r in rows], np.float32)
    lat = np.array([np.nan if r[2] is None else r[2] for r in rows], np.float32)
    np.testing.assert_array_equal(sites["lng"], lng)  # as written, to float32
    np.testing.assert_array_equal(sites["lat"], lat)

    def code(items, k, missing):
        return None if k == missing else items[k]["psgc"]

    for k, r in enumerate(rows):
        assert code(barangays, sites["barangay"][k], fmt.NO_BARANGAY) == r[3]
        assert code(places["municipalities"], sites["municipality"][k], fmt.NO_MUNICIPALITY) == r[4]
        province = code(places["provinces"], sites["province"][k], fmt.NO_PROVINCE)
        # A city in no province has no psgc_province in the ledger; the map lists it under the
        # province it lies in.
        assert r[5] is None or province == r[5]
        assert code(places["regions"], sites["region"][k], fmt.NO_REGION) == r[6]


def test_where_each_pin_is(sites):
    water = dict(zip(*np.unique(sites["water"], return_counts=True), strict=True))
    assert {int(k): int(v) for k, v in water.items()} == {
        fmt.WATER.index("land"): 249_410,
        fmt.WATER.index("municipal_waters"): 2_209,
        fmt.WATER.index("far_offshore"): 64,
        fmt.NO_PIN: 32_519,
    }
    assert np.isnan(sites["lng"][sites["water"] == fmt.NO_PIN]).all()
    assert not np.isnan(sites["lng"][sites["water"] != fmt.NO_PIN]).any()


def test_every_projects_red_flags_are_the_ledgers(con, projects, ids):  # 3
    rows = con.execute(
        "select contract_id, list_transform(red_flags, f -> f.code) from projects "
        "order by contract_id"
    ).fetchall()
    assert [r[0] for r in rows] == ids
    expected = np.array([fmt.red_flag_bits(codes) for _, codes in rows], np.uint32)
    np.testing.assert_array_equal(projects["red_flags"], expected)
    kinds = np.array([len(set(codes)) for _, codes in rows])
    np.testing.assert_array_equal(projects["band"], [fmt.band(k) for k in kinds])
    bands = np.bincount(projects["band"], minlength=2).tolist()
    assert bands == [209_529, 38_892]  # no red flag, and any (ADR 0041)


def test_every_projects_status_is_the_ledgers(con, projects, ids):
    rows = con.execute("select contract_id, status from projects order by contract_id").fetchall()
    assert [r[0] for r in rows] == ids
    expected = np.array([fmt.STATUSES.index(status) for _, status in rows], np.uint8)
    np.testing.assert_array_equal(projects["status"], expected)
    counts = np.bincount(projects["status"], minlength=len(fmt.STATUSES)).tolist()
    assert dict(zip(fmt.STATUSES, counts, strict=True)) == {
        "For Procurement": 6_800,
        "Not Yet Started": 853,
        "On-Going": 34_730,
        "Completed": 205_109,
        "Terminated": 929,
    }


def test_every_record_is_its_ledger_project(con, ids):  # 3
    expected = {
        r[0]: (r[1], r[2])
        for r in con.execute(
            "select contract_id, to_json(red_flags)::varchar, location_method from projects"
        ).fetchall()
    }
    seen = 0
    for path in sorted((OUT / "details").iterdir()):
        for record in json.loads(path.read_text(encoding="utf-8")):
            flags, method = expected[record["contract_id"]]
            assert record["red_flags"] == json.loads(flags)
            assert record["location_method"] == method
            assert record["contract_id"] == ids[seen]
            # red_flags[].component is a site's position in its record, counting from 1
            positions = [s["position"] for s in record["sites"]]
            assert positions == list(range(1, len(positions) + 1))
            assert all(f["component"] is None or f["component"] in positions
                       for f in record["red_flags"])  # fmt: skip
            seen += 1
    assert seen == 248_421


def record(contract_id: str, ids: list[str]) -> dict:
    i = ids.index(contract_id)
    chunk = json.loads((OUT / "details" / f"{i // fmt.CHUNK_SIZE:04d}.json").read_text("utf-8"))
    return chunk[i % fmt.CHUNK_SIZE]


def test_known_projects(sites, ids, places):  # 4
    def site_rows(contract_id):
        return np.flatnonzero(sites["project"] == ids.index(contract_id))

    def province(k):
        return places["provinces"][sites["province"][k]]["name"]

    # 22FC0015: pinned 280 km out, counted in Camarines Norte, in no city or municipality.
    (far,) = [k for k in site_rows("22FC0015") if sites["water"][k] == 2]
    assert province(far) == "Camarines Norte"
    assert sites["municipality"][far] == fmt.NO_MUNICIPALITY
    far_record = record("22FC0015", ids)
    assert far_record["sites"][0]["water_m"] > 275_000
    # Where each record came from, last, with its time in UTC as the ledger keeps it.
    assert list(far_record)[-3:] == ["source", "snapshot_id", "retrieved_at"]
    assert far_record["retrieved_at"] == "2026-10-16T14:53:12.355521+00:00"
    # 24MC0100: 12 components, all in Cotabato; components 6-8 are labelled CAPIZ, Region VI.
    rows = site_rows("24MC0100")
    assert len(rows) == 12
    assert {province(k) for k in rows} == {"Cotabato"}
    labelled = {s["position"]: s["province_label"] for s in record("24MC0100", ids)["sites"]}
    assert [n for n, label in labelled.items() if label == "CAPIZ"] == [6, 7, 8]
    flagged = {(f["component"], f["field"], f["value"], f["found"])
               for f in record("24MC0100", ids)["red_flags"]}  # fmt: skip
    for n in (6, 7, 8):
        assert (n, "components[].province", "CAPIZ", "Cotabato") in flagged
    # 19C00039: Pampanga.
    assert {province(k) for k in site_rows("19C00039")} == {"Pampanga"}


def test_every_source_record_is_the_raw_record_untouched(manifest, ids):
    """Each project's record as the raw file holds it (a card's Sources): every file in project
    order, and a record compared with the raw file itself."""
    folder, size = OUT / manifest["source_records"], manifest["chunk_size"]
    parts = sorted(folder.glob("*.json.gz"))
    assert len(parts) == -(-len(ids) // size)

    def part(k: int) -> list:
        return json.loads(gzip.decompress((folder / f"{k:04d}.json.gz").read_bytes()))

    assert [r["contractId"] for r in part(0)] == ids[:size]
    assert part(len(parts) - 1)[-1]["contractId"] == ids[-1]

    k = ids.index("24A00682")
    record = part(k // size)[k % size]
    raw = duckdb.connect().execute(
        "select to_json(t) from read_parquet(?) t where contractId = '24A00682'",
        [str(HF_SNAPSHOT)],
    )
    assert record == json.loads(raw.fetchone()[0])
    assert record["budget"] == 0.0  # as the source records it; GhostWatch reads it as not recorded
    assert record["advertisementDate"] == "2025-05-27 00:00:00.0000000"
