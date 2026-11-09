"""Building the ledger into numbered snapshots (A1 step 8), from the real snapshot and places."""

import json
import time

import duckdb
import pytest
from ghostwatch_pipeline.ledger.build import (
    Inputs,
    SnapshotExists,
    build_snapshot,
    next_snapshot_id,
    write_snapshot,
)
from ghostwatch_pipeline.paths import PLACES, PSGC_DATAFILE

ROWS = {"projects": 248_421, "bidders": 814_767, "components": 284_202}


@pytest.fixture(scope="module")
def inputs(raw, reference):
    return Inputs(raw=raw, places=PLACES, psgc=PSGC_DATAFILE)


@pytest.fixture(scope="module")
def written(tmp_path_factory, ledger, inputs):
    """The session's ledger written as a snapshot named "test": (folder, manifest)."""
    con, report = ledger
    folder = tmp_path_factory.mktemp("snapshots") / "test"
    try:
        manifest = write_snapshot(con, folder, inputs, report)
    finally:
        con.execute("reset threads")  # write_snapshot writes with one thread
    return folder, manifest


def test_snapshots_are_numbered_from_v1(tmp_path):
    assert next_snapshot_id(tmp_path) == "v1"
    for name in ("v1", "v2", "v10", "notes", "vx"):
        (tmp_path / name).mkdir()
    assert next_snapshot_id(tmp_path) == "v11"


def test_a_snapshot_is_written_with_its_manifest_and_report(written, inputs):
    folder, manifest = written
    assert sorted(p.name for p in folder.iterdir()) == [
        "bidders.parquet",
        "components.parquet",
        "manifest.json",
        "projects.parquet",
        "report.json",
    ]
    assert manifest["snapshot_id"] == "test"
    assert manifest["raw_sha256"] == inputs.raw.sha256
    assert {t: m["rows"] for t, m in manifest["tables"].items()} == ROWS
    assert json.loads((folder / "manifest.json").read_text(encoding="utf-8")) == manifest
    ids = [
        c
        for (c,) in duckdb.connect()
        .execute(f"select contract_id from '{(folder / 'projects.parquet').as_posix()}'")
        .fetchall()
    ]
    assert ids == sorted(ids)  # in order


def test_a_snapshot_is_never_overwritten(written, ledger, inputs):
    folder, _ = written
    con, report = ledger
    with pytest.raises(SnapshotExists):
        write_snapshot(con, folder, inputs, report)


def test_rebuilding_gives_byte_identical_files_in_under_ten_minutes(tmp_path, written, inputs):
    start = time.monotonic()
    again = build_snapshot(inputs, tmp_path, "test")
    elapsed = time.monotonic() - start
    assert elapsed < 600  # criterion 21
    folder, _ = written
    for name in (
        "projects.parquet",
        "bidders.parquet",
        "components.parquet",
        "manifest.json",
        "report.json",
    ):
        assert (folder / name).read_bytes() == (again / name).read_bytes(), name  # criterion 18
