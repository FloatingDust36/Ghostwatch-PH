"""The raw snapshot reader: provenance, never-modified check, expected layout (A1 step 1).

The checks that a changed file stops the build work on a copy of the real snapshot."""

import datetime as dt
import hashlib
import json
import shutil

import duckdb
import pytest
from ghostwatch_core.ledger.raw import (
    INGESTED_BY,
    RAW_SCHEMA,
    RawSnapshotError,
    connect,
    open_raw,
)
from ghostwatch_pipeline.paths import HF_SNAPSHOT


@pytest.fixture
def copy(tmp_path, raw):
    """A copy of the real snapshot and its PROVENANCE.json in tmp_path; returns the parquet."""
    shutil.copy(HF_SNAPSHOT.parent / "PROVENANCE.json", tmp_path / "PROVENANCE.json")
    return shutil.copy(HF_SNAPSHOT, tmp_path / HF_SNAPSHOT.name)


def test_opens_the_snapshot_with_its_provenance(raw):
    assert raw.source == "huggingface.co/datasets/bettergovph/dpwh-transparency-data"
    assert raw.license == "CC0-1.0"
    # Seven fractional digits, as the download recorded them, read to the microsecond.
    assert raw.retrieved_at == dt.datetime(2026, 10, 16, 14, 53, 12, 355521, tzinfo=dt.UTC)
    assert len(RAW_SCHEMA) == 52


def test_a_file_changed_after_download_stops_the_build(copy):
    with open(copy, "ab") as f:
        f.write(b"tampered")
    with pytest.raises(RawSnapshotError, match="changed since it was downloaded"):
        open_raw(copy)


def test_a_re_shaped_file_stops_the_build(tmp_path, copy):
    # Rewrite it without one column, with a matching checksum: the layout check must catch it.
    reshaped = tmp_path / "reshaped.parquet"
    duckdb.sql(
        f"copy (select * exclude (awardAmount) from read_parquet('{copy.as_posix()}')) "
        f"to '{reshaped.as_posix()}' (format parquet)"
    )
    provenance = json.loads((tmp_path / "PROVENANCE.json").read_text(encoding="utf-8-sig"))
    provenance |= {
        "file": reshaped.name,
        "sha256": hashlib.sha256(reshaped.read_bytes()).hexdigest(),
    }
    (tmp_path / "PROVENANCE.json").write_text(json.dumps(provenance), encoding="utf-8")
    with pytest.raises(RawSnapshotError, match=r"missing \['awardAmount'\]"):
        open_raw(reshaped)


def test_provenance_describing_another_file_stops_the_build(tmp_path, copy):
    renamed = copy.rename(tmp_path / "other.parquet")
    with pytest.raises(RawSnapshotError, match=f"describes {HF_SNAPSHOT.name}"):
        open_raw(renamed)


def test_connection_has_the_rows_and_one_provenance_row(raw):
    con = connect(raw, "v1")
    assert con.execute("select count(*) from raw").fetchone() == (248_421,)
    rows = con.execute("select * from provenance").fetchall()
    assert len(rows) == 1
    source, snapshot_id, retrieved_at, ingested_by = rows[0]
    assert (source, snapshot_id, ingested_by) == (raw.source, "v1", INGESTED_BY)
    assert retrieved_at.replace(tzinfo=dt.UTC) == raw.retrieved_at  # stored in UTC
