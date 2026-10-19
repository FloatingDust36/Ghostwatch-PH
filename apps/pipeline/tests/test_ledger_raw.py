"""The raw snapshot reader: provenance, never-modified check, expected layout (A1 step 1)."""

import datetime as dt
import hashlib
import json

import duckdb
import pytest
from ghostwatch_pipeline.ledger.raw import (
    INGESTED_BY,
    RAW_SCHEMA,
    RawSnapshotError,
    connect,
    open_raw,
)
from ghostwatch_pipeline.paths import HF_SNAPSHOT


def test_opens_a_snapshot_with_its_provenance(tmp_path, raw_record, write_raw):
    path = write_raw(tmp_path, [raw_record(contractId="A"), raw_record(contractId="B")])
    raw = open_raw(path)
    assert raw.source == "test"
    assert raw.license == "CC0-1.0"
    # Seven fractional digits, as the download recorded them, read to the microsecond.
    assert raw.retrieved_at == dt.datetime(2026, 10, 16, 14, 53, 12, 355521, tzinfo=dt.UTC)


def test_a_file_changed_after_download_stops_the_build(tmp_path, raw_record, write_raw):
    path = write_raw(tmp_path, [raw_record()])
    with open(path, "ab") as f:
        f.write(b"tampered")
    with pytest.raises(RawSnapshotError, match="changed since it was downloaded"):
        open_raw(path)


def test_a_re_shaped_file_stops_the_build(tmp_path, raw_record, write_raw):
    path = write_raw(tmp_path, [raw_record()])
    # Rewrite it without one column, with a matching checksum: the layout check must catch it.
    duckdb.sql(
        f"copy (select * exclude (awardAmount) from read_parquet('{path.as_posix()}')) "
        f"to '{(tmp_path / 'reshaped.parquet').as_posix()}' (format parquet)"
    )
    reshaped = tmp_path / "reshaped.parquet"
    provenance = json.loads((tmp_path / "PROVENANCE.json").read_text(encoding="utf-8"))
    provenance |= {
        "file": reshaped.name,
        "sha256": hashlib.sha256(reshaped.read_bytes()).hexdigest(),
    }
    (tmp_path / "PROVENANCE.json").write_text(json.dumps(provenance), encoding="utf-8")
    with pytest.raises(RawSnapshotError, match=r"missing \['awardAmount'\]"):
        open_raw(reshaped)


def test_provenance_describing_another_file_stops_the_build(tmp_path, raw_record, write_raw):
    path = write_raw(tmp_path, [raw_record()])
    renamed = path.rename(tmp_path / "other.parquet")
    with pytest.raises(RawSnapshotError, match="describes snapshot.parquet"):
        open_raw(renamed)


def test_connection_has_the_rows_and_one_provenance_row(tmp_path, raw_record, write_raw):
    raw = open_raw(write_raw(tmp_path, [raw_record(contractId=c) for c in ("A", "B", "C")]))
    con = connect(raw, "v1")
    assert con.execute("select count(*) from raw").fetchone() == (3,)
    source, snapshot_id, retrieved_at, ingested_by = con.execute(
        "select * from provenance"
    ).fetchone()
    assert (source, snapshot_id, ingested_by) == ("test", "v1", INGESTED_BY)
    assert retrieved_at.replace(tzinfo=dt.UTC) == raw.retrieved_at  # stored in UTC


@pytest.mark.skipif(not HF_SNAPSHOT.exists(), reason="real snapshot not downloaded")
def test_the_real_snapshot_is_unchanged_and_laid_out_as_expected():
    raw = open_raw(HF_SNAPSHOT)
    assert raw.license == "CC0-1.0"
    assert raw.source == "huggingface.co/datasets/bettergovph/dpwh-transparency-data"
    assert len(RAW_SCHEMA) == 52
