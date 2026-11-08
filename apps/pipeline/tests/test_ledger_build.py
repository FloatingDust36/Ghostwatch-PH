"""Building the ledger into numbered snapshots (A1 step 8)."""

import json
import time

import duckdb
import numpy as np
import pytest
import shapely
from ghostwatch_pipeline.ledger.bidders import build_bidders
from ghostwatch_pipeline.ledger.build import (
    Inputs,
    SnapshotExists,
    build_snapshot,
    next_snapshot_id,
    write_snapshot,
)
from ghostwatch_pipeline.ledger.components import build_components
from ghostwatch_pipeline.ledger.location import locate_projects
from ghostwatch_pipeline.ledger.placenames import PlaceNames
from ghostwatch_pipeline.ledger.projects import build_projects
from ghostwatch_pipeline.ledger.raw import connect, open_raw
from ghostwatch_pipeline.ledger.redflags import LabelCheck, build_red_flags
from ghostwatch_pipeline.ledger.sites import BarangayShapes, place_components
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE
from ghostwatch_pipeline.places.psgc import Psgc

PSGC = Psgc(
    names={
        "0300000000": "Region III (Central Luzon)",
        "0301400000": "Bulacan",
        "0301410000": "City of Malolos",
        "0301410001": "Atlag",
    },
    levels={"0300000000": "Reg", "0301400000": "Prov", "0301410000": "City", "0301410001": "Bgy"},
)
NAMES = PlaceNames.from_psgc(PSGC)
SHAPES = BarangayShapes(
    shapes=np.array([shapely.box(120.0, 14.0, 120.1, 14.1)]),
    barangay=np.array(["0301410001"], dtype=object),
    town=np.array(["0301410000"], dtype=object),
)


def component(component_id, lat=None, lng=None):
    return {
        "componentId": component_id,
        "description": "Road Widening - Somewhere",
        "infraType": "Roads",
        "typeOfWork": "Road Widening",
        "region": "Region III",
        "province": "BULACAN",
        "coordinates": None
        if lat is None
        else {
            "latitude": lat,
            "longitude": lng,
            "source": "infra_track",
            "locationVerified": False,
        },
    }


def small_build(raw, snapshot_id):
    """Every step, on small records and the small places above."""
    con = connect(raw, snapshot_id)
    report = {"projects": build_projects(con), "bidders": build_bidders(con)}
    report["components"] = build_components(con)
    report["placed"] = place_components(con, SHAPES, PSGC, NAMES)
    report["location"] = locate_projects(con)
    report["red_flags"] = build_red_flags(con, LabelCheck(NAMES, {}))
    return con, report


@pytest.fixture
def inputs(tmp_path, raw_record, write_raw):
    records = [
        raw_record(
            contractId="B",
            components=[component("C1", 14.05, 120.05), component("C2")],
            bidders=[{"name": "X (1)", "pcabId": "1", "participation": 100.0, "isWinner": True}],
        ),
        raw_record(contractId="A", components=[], budget=0.0),
    ]
    psgc = tmp_path / "psgc.xlsx"
    psgc.write_bytes(b"stand-in for PSA's file")
    return Inputs(raw=open_raw(write_raw(tmp_path / "raw", records)), places=tmp_path, psgc=psgc)


def test_snapshots_are_numbered_from_v1(tmp_path):
    assert next_snapshot_id(tmp_path) == "v1"
    for name in ("v1", "v2", "v10", "notes", "vx"):
        (tmp_path / name).mkdir()
    assert next_snapshot_id(tmp_path) == "v11"


def test_a_snapshot_is_written_with_its_manifest_and_report(tmp_path, inputs):
    con, report = small_build(inputs.raw, "v1")
    folder = tmp_path / "snapshots" / "v1"
    manifest = write_snapshot(con, folder, inputs, report)
    assert sorted(p.name for p in folder.iterdir()) == [
        "bidders.parquet",
        "components.parquet",
        "manifest.json",
        "projects.parquet",
        "report.json",
    ]
    assert manifest["snapshot_id"] == "v1"
    assert manifest["raw_sha256"] == inputs.raw.sha256
    assert {t: m["rows"] for t, m in manifest["tables"].items()} == {
        "projects": 2,
        "bidders": 1,
        "components": 2,
    }
    assert json.loads((folder / "manifest.json").read_text(encoding="utf-8")) == manifest
    written = (
        duckdb.connect()
        .execute(
            f"select contract_id, location_method, len(red_flags), snapshot_id "
            f"from '{(folder / 'projects.parquet').as_posix()}'"
        )
        .fetchall()
    )
    assert written == [("A", "none", 2, "v1"), ("B", "coordinates", 1, "v1")]  # in order


def test_a_snapshot_is_never_overwritten(tmp_path, inputs):
    con, report = small_build(inputs.raw, "v1")
    folder = tmp_path / "v1"
    write_snapshot(con, folder, inputs, report)
    with pytest.raises(SnapshotExists):
        write_snapshot(con, folder, inputs, report)


def test_rebuilding_gives_byte_identical_files(tmp_path, inputs):
    folders = []
    for k in (1, 2):
        con, report = small_build(inputs.raw, "v1")
        folder = tmp_path / f"build{k}" / "v1"
        write_snapshot(con, folder, inputs, report)
        folders.append(folder)
    for name in ("projects.parquet", "bidders.parquet", "components.parquet", "manifest.json"):
        assert (folders[0] / name).read_bytes() == (folders[1] / name).read_bytes(), name
    assert (folders[0] / "report.json").read_bytes() == (folders[1] / "report.json").read_bytes()


@pytest.mark.skipif(
    not HF_SNAPSHOT.exists()
    or not (PLACES / "barangays-detail.fgb").exists()
    or not PSGC_DATAFILE.exists(),
    reason="real snapshot, places, or PSGC not available",
)
def test_the_real_snapshot_builds_in_under_ten_minutes(tmp_path):
    start = time.monotonic()
    inputs = Inputs(raw=open_raw(HF_SNAPSHOT), places=PLACES, psgc=PSGC_DATAFILE)
    folder = build_snapshot(inputs, tmp_path)
    elapsed = time.monotonic() - start
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    assert folder.name == "v1"
    assert {t: m["rows"] for t, m in manifest["tables"].items()} == {
        "projects": 248_421,
        "bidders": 814_767,
        "components": 284_202,
    }
    assert elapsed < 600  # criterion 21
    print(f"built in {elapsed:.0f} s")
