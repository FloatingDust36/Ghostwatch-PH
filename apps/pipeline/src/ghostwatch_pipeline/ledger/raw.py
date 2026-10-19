"""The raw snapshot: the CC0 parquet exactly as downloaded, with the PROVENANCE.json beside it.

Raw files are never modified (A1 criterion 16): opening one checks its checksum against the one
recorded at download, and its columns against the layout the ledger is written for, so a changed
or re-shaped file stops the build instead of being read wrongly.
"""

import datetime as dt
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path

import duckdb

from ghostwatch_pipeline.paths import HF_SNAPSHOT

# Who ingested each row (B9 provenance): this code, as opposed to a person or another tool.
INGESTED_BY = "ghostwatch_pipeline.ledger"

_COMPONENT = (
    "STRUCT(componentId VARCHAR, description VARCHAR, infraType VARCHAR, typeOfWork VARCHAR, "
    "region VARCHAR, province VARCHAR, coordinates STRUCT(latitude DOUBLE, longitude DOUBLE, "
    '"source" VARCHAR, locationVerified BOOLEAN))[]'
)
_BIDDER = 'STRUCT("name" VARCHAR, pcabId VARCHAR, participation DOUBLE, isWinner BOOLEAN)[]'
_COORDINATE = (
    "STRUCT(componentId VARCHAR, description VARCHAR, latitude DOUBLE, longitude DOUBLE, "
    '"source" VARCHAR, locationVerified BOOLEAN)[]'
)

# The raw snapshot's columns and DuckDB types, in file order (the bettergovph `all_details` export).
RAW_SCHEMA: dict[str, str] = {
    "contractId": "VARCHAR",
    "description": "VARCHAR",
    "category": "VARCHAR",
    "status": "VARCHAR",
    "budget": "DOUBLE",
    "amountPaid": "BIGINT",
    "progress": "DOUBLE",
    "region": "VARCHAR",
    "province": "VARCHAR",
    "infraType": "VARCHAR",
    "latitude": "DOUBLE",
    "longitude": "DOUBLE",
    "verified": "BOOLEAN",
    "infraType_1": "VARCHAR",
    "contractor": "VARCHAR",
    "startDate": "DATE",
    "completionDate": "DATE",
    "infraYear": "VARCHAR",
    "contractEffectivityDate": "DATE",
    "expiryDate": "DATE",
    "nysReason": "JSON",
    "programName": "VARCHAR",
    "sourceOfFunds": "VARCHAR",
    "isVerifiedByDpwh": "BOOLEAN",
    "isVerifiedByPublic": "BOOLEAN",
    "isLive": "BOOLEAN",
    "livestreamUrl": "VARCHAR",
    "livestreamVideoId": "VARCHAR",
    "livestreamDetectedAt": "VARCHAR",
    "components": _COMPONENT,
    "winnerNames": "VARCHAR",
    "bidders": _BIDDER,
    "contractName": "VARCHAR",
    "abc": "VARCHAR",
    "status_1": "VARCHAR",
    "fundingInstrument": "VARCHAR",
    "advertisementDate": "VARCHAR",
    "bidSubmissionDeadline": "VARCHAR",
    "dateOfAward": "VARCHAR",
    "awardAmount": "VARCHAR",
    "advertisement": "VARCHAR",
    "contractAgreement": "VARCHAR",
    "noticeOfAward": "VARCHAR",
    "noticeToProceed": "VARCHAR",
    "programOfWork": "VARCHAR",
    "engineeringDesign": "VARCHAR",
    "latitude_1": "DOUBLE",
    "longitude_1": "DOUBLE",
    "coordinates": _COORDINATE,
    "totalImages": "BIGINT",
    "latestImageDate": "VARCHAR",
    "hasImages": "BOOLEAN",
}


class RawSnapshotError(Exception):
    """The raw snapshot is not what the ledger expects: changed since download, or re-shaped."""


@dataclass(frozen=True)
class RawSnapshot:
    path: Path
    source: str
    license: str
    url: str
    retrieved_at: dt.datetime
    sha256: str


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def open_raw(path: Path = HF_SNAPSHOT) -> RawSnapshot:
    """The raw snapshot at `path`, checked against its PROVENANCE.json and the expected columns."""
    # utf-8-sig: the file may start with a byte-order mark (PowerShell writes one).
    provenance = json.loads((path.parent / "PROVENANCE.json").read_text(encoding="utf-8-sig"))
    if provenance.get("file") != path.name:
        raise RawSnapshotError(
            f"{path.parent / 'PROVENANCE.json'} describes {provenance.get('file')}"
        )
    actual = sha256_of(path)
    if actual != provenance["sha256"]:
        raise RawSnapshotError(
            f"{path} changed since it was downloaded (sha256 {actual}, recorded "
            f"{provenance['sha256']}); raw files must never be modified"
        )
    columns = duckdb.sql(f"describe select * from read_parquet('{path.as_posix()}')").fetchall()
    found = {name: kind for name, kind, *_ in columns}
    if found != RAW_SCHEMA:
        missing = sorted(set(RAW_SCHEMA) - set(found))
        extra = sorted(set(found) - set(RAW_SCHEMA))
        retyped = sorted(c for c in set(found) & set(RAW_SCHEMA) if found[c] != RAW_SCHEMA[c])
        raise RawSnapshotError(
            f"{path} is not laid out as expected: missing {missing}, unexpected {extra}, "
            f"different types {retyped}"
        )
    return RawSnapshot(
        path=path,
        source=provenance["source"],
        license=provenance["license"],
        url=provenance["url"],
        retrieved_at=dt.datetime.fromisoformat(_microseconds(provenance["retrieved_at"])),
        sha256=actual,
    )


def _microseconds(timestamp: str) -> str:
    """Trim fractional seconds to six digits ("…12.3555210Z" → "…12.355521Z") for fromisoformat."""
    head, dot, rest = timestamp.partition(".")
    if not dot:
        return timestamp
    digits = rest.rstrip("Z")
    return f"{head}.{digits[:6]}{'Z' if rest.endswith('Z') else ''}"


def connect(raw: RawSnapshot, snapshot_id: str) -> duckdb.DuckDBPyConnection:
    """A DuckDB connection with two views for building the ledger: `raw` (the snapshot's rows) and
    `provenance` (one row: the B9 columns every ledger table carries). `retrieved_at` is a plain
    timestamp in UTC."""
    con = duckdb.connect()
    con.execute(f"create view raw as select * from read_parquet('{raw.path.as_posix()}')")
    con.execute(
        "create table provenance as select ?::varchar as source, ?::varchar as snapshot_id, "
        "?::timestamp as retrieved_at, ?::varchar as ingested_by",
        [
            raw.source,
            snapshot_id,
            raw.retrieved_at.astimezone(dt.UTC).replace(tzinfo=None),
            INGESTED_BY,
        ],
    )
    return con
