import hashlib
import json
from pathlib import Path

import duckdb
import pytest
from ghostwatch_pipeline.ledger.raw import RAW_SCHEMA
from ghostwatch_pipeline.mock import generate
from ghostwatch_pipeline.mock.fixture import squares, squares_profile
from ghostwatch_pipeline.mock.geography import Geography


@pytest.fixture(scope="session")
def geo() -> Geography:
    return squares()


@pytest.fixture(scope="session")
def profile() -> dict:
    return squares_profile()


@pytest.fixture(scope="session")
def result(geo, profile) -> generate.Result:
    return generate.generate(profile, geo, count=20_000)


def _raw_record(**fields) -> dict:
    """One project as the raw snapshot holds it: every column present (null unless given), with
    nested components and bidders as lists of dicts."""
    record = {column: None for column in RAW_SCHEMA}
    record.update(
        contractId="TEST0001",
        description="CONSTRUCTION OF MULTI-PURPOSE BUILDING, BRGY. MALOCO, IBAJAY, AKLAN",
        category="Buildings and Facilities",
        status="Completed",
        components=[],
        bidders=[],
    )
    record.update(fields)
    return record


def _write_raw(
    folder: Path, records: list[dict], retrieved_at: str = "2026-10-16T14:53:12.3555210Z"
) -> Path:
    """Write records as a raw snapshot (parquet with the exact raw columns and types, and its
    PROVENANCE.json) into `folder`; returns the parquet's path."""
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / "snapshot.parquet"
    con = duckdb.connect()
    con.execute("create table raw (" + ", ".join(f'"{c}" {t}' for c, t in RAW_SCHEMA.items()) + ")")
    placeholders = ", ".join("?" for _ in RAW_SCHEMA)
    con.executemany(
        f"insert into raw values ({placeholders})",
        [[record[c] for c in RAW_SCHEMA] for record in records],
    )
    con.execute(f"copy raw to '{path.as_posix()}' (format parquet)")
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    (folder / "PROVENANCE.json").write_text(
        json.dumps(
            {
                "source": "test",
                "license": "CC0-1.0",
                "sha256": digest,
                "retrieved_at": retrieved_at,
                "url": "https://example.test/snapshot.parquet",
                "file": path.name,
            }
        ),
        encoding="utf-8",
    )
    return path


@pytest.fixture
def raw_record():
    """Builds one raw record: `raw_record(contractId="X", components=[...])`."""
    return _raw_record


@pytest.fixture
def write_raw():
    """Writes raw records as a snapshot: `write_raw(folder, [record, ...])` → parquet path."""
    return _write_raw
