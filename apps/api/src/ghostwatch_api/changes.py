"""How a record DPWH gave differs from what the map shows (A17, ADRs 0062, 0063): the record
published from the admin screen, or, for a project never published, the data the map was built
from.

The comparison reads the fingerprint's columns (`ghostwatch_core.dpwh`): the same ones that decide
whether a fetched project is new or changed. The list in the Changes column and the first step of a
run are both worded here, so they always say the same thing. Values are shown exactly as recorded:
nothing is rounded or shortened.
"""

import copy
import gzip
import json
from functools import lru_cache
from typing import Any

from ghostwatch_core.dpwh import NotAProject, comparable, flatten

from ghostwatch_api.projects import data_source, projects, read_data
from ghostwatch_api.reference import map_manifest


@lru_cache(maxsize=8)
def _details(chunk: int) -> list[dict]:
    return json.loads(read_data(data_source(), f"details/{chunk:04d}.json"))


@lru_cache(maxsize=8)
def _source_chunk(chunk: int) -> list[dict]:
    folder = map_manifest().get("source_records")
    return json.loads(gzip.decompress(read_data(data_source(), f"{folder}/{chunk:04d}.json.gz")))


def flat_record(record: dict | None) -> dict | None:
    """A record in the raw columns the comparison reads. What a published project keeps is DPWH's
    answer as received, which is flattened; a record of the first load already is in the columns."""
    if isinstance(record, dict) and "data" in record and "code" in record:
        try:
            return flatten(record)
        except NotAProject:
            return record
    return record


def source_record(contract_id: str) -> dict | None:
    """The project's original record in the data the map was built from (the raw columns, as
    DPWH's data gave them), or None if it isn't on the map or the data holds no originals."""
    index = projects().index.get(contract_id)
    if index is None or not map_manifest().get("source_records"):
        return None
    size = map_manifest()["chunk_size"]
    return copy.deepcopy(_source_chunk(index // size)[index % size])


def map_record(contract_id: str) -> dict | None:
    """The project's full record as the map has it (its details chunk), or None if not on it."""
    index = projects().index.get(contract_id)
    if index is None:
        return None
    size = map_manifest()["chunk_size"]
    return copy.deepcopy(_details(index // size)[index % size])


# The single values, in plain words, in the order a person looks for them: shown "was → now".
VALUE_WORDS = {
    "status": "status", "progress": "progress", "budget": "budget", "amountPaid": "amount paid",
    "awardAmount": "contract amount", "abc": "approved budget", "contractor": "contractor",
    "startDate": "start date", "completionDate": "completion date",
    "contractEffectivityDate": "effectivity date", "expiryDate": "expiry date",
    "dateOfAward": "award date", "advertisementDate": "advertisement date",
    "bidSubmissionDeadline": "bid deadline", "description": "description",
    "contractName": "contract name", "category": "category", "infraType": "type of work",
    "infraType_1": "type of work (infraType_1)", "infraYear": "year", "programName": "program",
    "sourceOfFunds": "source of funds", "fundingInstrument": "funding instrument",
    "status_1": "procurement status", "region": "region", "province": "province",
    "nysReason": "reason for non-start", "winnerNames": "winner", "verified": "location verified",
    "isVerifiedByDpwh": "verified by DPWH", "isVerifiedByPublic": "verified by the public",
}  # fmt: skip

# The document links: said as added, removed, or a new link (the links are read in Compare).
DOCUMENT_WORDS = {
    "contractAgreement": "contract agreement", "noticeOfAward": "notice of award",
    "noticeToProceed": "notice to proceed", "advertisement": "advertisement",
    "programOfWork": "program of work", "engineeringDesign": "engineering design",
}  # fmt: skip


def _shown(value: Any) -> str:
    """A value as recorded: numbers with thousands separators and every decimal they have."""
    if value in (None, ""):
        return "none"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, int | float):
        return f"{value:,}"
    if isinstance(value, dict | list):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _point(item: dict) -> str:
    latitude, longitude = item.get("latitude"), item.get("longitude")
    if latitude is None and longitude is None:
        return "none"
    return f"{latitude}, {longitude}"


def _without_points(components: list) -> list:
    return [
        {k: v for k, v in c.items() if k != "coordinates"} if isinstance(c, dict) else c
        for c in components
    ]


def _points(components: list) -> list:
    return [(c or {}).get("coordinates") for c in components]


def _location_changes(ours: dict, theirs: dict) -> list[str]:
    said = []
    if (ours.get("latitude"), ours.get("longitude")) != (
        theirs.get("latitude"),
        theirs.get("longitude"),
    ):
        said.append(f"location: {_point(ours)} → {_point(theirs)}")
    a, b = ours.get("components") or [], theirs.get("components") or []
    if len(a) == len(b):
        moved = [i for i, (x, y) in enumerate(zip(_points(a), _points(b))) if x != y]
        if len(moved) == 1:
            was, now = (_points(c)[moved[0]] or {} for c in (a, b))
            if _point(was) != _point(now):
                said.append(f"component location: {_point(was)} → {_point(now)}")
            else:
                said.append("component location: its source or verification differs")
        elif moved:
            said.append(f"component locations: {len(moved)} of {len(a)} differ")
    return said


def what_changed(record: dict, comparison: str, published: dict | None = None) -> list[str]:
    """In words, how a fetched record differs from what the map shows (`published` is the record
    published for this project, if any): "status:
    Ongoing → Completed" for a value, the two points for a location, "bidders: 3 → 4" for a list,
    "notice of award: added" for a document link. Every fingerprinted column that differs is named."""
    contract_id = record["contractId"].upper()
    if comparison == "new" or (published is None and map_record(contract_id) is None):
        return ["New to the map"]
    original = published or source_record(contract_id)
    if original is None:
        return ["Some details differ: open Compare to see which"]
    ours, theirs = comparable(original), comparable(record)
    differs = {k for k in theirs if ours.get(k) != theirs[k]}
    said = [
        f"{label}: {_shown(ours.get(column))} → {_shown(theirs.get(column))}"
        for column, label in VALUE_WORDS.items()
        if column in differs
    ]
    for column, label in DOCUMENT_WORDS.items():
        if column in differs:
            how = (
                "added" if not ours.get(column) else "removed" if not theirs[column] else "new link"
            )
            said.append(f"{label}: {how}")
    for column in ("bidders", "components"):
        a, b = ours.get(column) or [], theirs.get(column) or []
        if len(a) != len(b):
            said.append(f"{column}: {len(a)} → {len(b)}")
        elif column == "bidders" and a != b:
            said.append("bidders: details differ")
        elif column == "components" and _without_points(a) != _without_points(b):
            said.append("components: details differ")
    located = _location_changes(ours, theirs)
    said += located
    # DPWH repeats the location in other columns: named only when nothing above already says it.
    repeats = {"latitude_1", "longitude_1", "coordinates"}
    if differs & repeats and not located and "components" not in differs:
        said.append("coordinates: DPWH's other copy of the location differs")
    return said or ["Some details differ: open Compare to see which"]
