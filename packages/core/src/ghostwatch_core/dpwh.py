"""A project as DPWH's Transparency API returns it, and as the ledger reads it (A17, ADR 0023).

`https://api.transparency.dpwh.gov.ph/projects/{contractId}` answers
`{"status": 200, "code": "SUCCESS", "data": {...}}` with nested `location`, `procurement`,
`links`, and `imageSummary`. The ledger reads the flat columns of the raw snapshot (the
BetterGov export of the same API), so an imported record is flattened into exactly those columns.

The fingerprint tells whether an imported record differs from the current data. Every value is
compared exactly as recorded, with no rounding, and the document links are compared too (ADR
0062). It leaves out only what changes without the project changing: the photo counts and the
livestream fields.
"""

import datetime as dt
import decimal
import hashlib
import json
import re
from typing import Any

CONTRACT_ID = re.compile(r"^[A-Za-z0-9-]{1,40}$")

# The raw snapshot's columns, in file order (the pipeline's RAW_SCHEMA has their types).
RAW_COLUMNS = (
    "contractId", "description", "category", "status", "budget", "amountPaid", "progress",
    "region", "province", "infraType", "latitude", "longitude", "verified", "infraType_1",
    "contractor", "startDate", "completionDate", "infraYear", "contractEffectivityDate",
    "expiryDate", "nysReason", "programName", "sourceOfFunds", "isVerifiedByDpwh",
    "isVerifiedByPublic", "isLive", "livestreamUrl", "livestreamVideoId", "livestreamDetectedAt",
    "components", "winnerNames", "bidders", "contractName", "abc", "status_1",
    "fundingInstrument", "advertisementDate", "bidSubmissionDeadline", "dateOfAward",
    "awardAmount", "advertisement", "contractAgreement", "noticeOfAward", "noticeToProceed",
    "programOfWork", "engineeringDesign", "latitude_1", "longitude_1", "coordinates",
    "totalImages", "latestImageDate", "hasImages",
)  # fmt: skip

NOT_FINGERPRINTED = {
    "totalImages", "latestImageDate", "hasImages", "isLive", "livestreamUrl",
    "livestreamVideoId", "livestreamDetectedAt",
}  # fmt: skip


class NotAProject(ValueError):
    """The file isn't one project as DPWH's API returns it."""


def _text(value: Any) -> str | None:
    if value is None:
        return None
    return str(value)


def _component(c: dict) -> dict:
    coordinates = c.get("coordinates") or {}
    return {
        "componentId": c.get("componentId"),
        "description": c.get("description"),
        "infraType": c.get("infraType"),
        "typeOfWork": c.get("typeOfWork"),
        "region": c.get("region"),
        "province": c.get("province"),
        "coordinates": {
            "latitude": coordinates.get("latitude"),
            "longitude": coordinates.get("longitude"),
            "source": coordinates.get("source"),
            "locationVerified": coordinates.get("locationVerified"),
        },
    }


def flatten(response: Any) -> dict:
    """The raw snapshot's columns for one API response. Raises NotAProject with the reason."""
    if not isinstance(response, dict) or "data" not in response:
        raise NotAProject("not a response from DPWH's API (no data)")
    if response.get("code") != "SUCCESS":
        raise NotAProject(f"DPWH's API answered {response.get('code')!r}, not SUCCESS")
    d = response["data"]
    if not isinstance(d, dict):
        raise NotAProject("its data is a list: save one project's page, not a list page")
    contract_id = d.get("contractId")
    if not isinstance(contract_id, str) or not CONTRACT_ID.match(contract_id):
        raise NotAProject("it has no valid contract ID")
    location = d.get("location") or {}
    point = location.get("coordinates") or {}
    procurement = d.get("procurement") or {}
    links = d.get("links") or {}
    images = d.get("imageSummary") or {}
    record = {
        "contractId": contract_id,
        "description": d.get("description"),
        "category": d.get("category"),
        "status": d.get("status"),
        "budget": d.get("budget"),
        "amountPaid": d.get("amountPaid"),
        "progress": d.get("progress"),
        "region": location.get("region"),
        "province": location.get("province"),
        "infraType": location.get("infraType"),
        "latitude": point.get("latitude"),
        "longitude": point.get("longitude"),
        "verified": point.get("verified"),
        "infraType_1": d.get("infraType"),
        "contractor": d.get("contractor"),
        "startDate": d.get("startDate"),
        "completionDate": d.get("completionDate"),
        "infraYear": _text(d.get("infraYear")),
        "contractEffectivityDate": d.get("contractEffectivityDate"),
        "expiryDate": d.get("expiryDate"),
        "nysReason": None if d.get("nysReason") is None else json.dumps(d["nysReason"]),
        "programName": d.get("programName"),
        "sourceOfFunds": d.get("sourceOfFunds"),
        "isVerifiedByDpwh": d.get("isVerifiedByDpwh"),
        "isVerifiedByPublic": d.get("isVerifiedByPublic"),
        "isLive": d.get("isLive"),
        "livestreamUrl": d.get("livestreamUrl"),
        "livestreamVideoId": d.get("livestreamVideoId"),
        "livestreamDetectedAt": d.get("livestreamDetectedAt"),
        "components": [_component(c) for c in d.get("components") or []],
        "winnerNames": d.get("winnerNames"),
        "bidders": [
            {
                "name": b.get("name"),
                "pcabId": b.get("pcabId"),
                "participation": b.get("participation"),
                "isWinner": b.get("isWinner"),
            }
            for b in d.get("bidders") or []
        ],
        "contractName": procurement.get("contractName"),
        "abc": _text(procurement.get("abc")),
        "status_1": procurement.get("status"),
        "fundingInstrument": procurement.get("fundingInstrument"),
        "advertisementDate": _text(procurement.get("advertisementDate")),
        "bidSubmissionDeadline": _text(procurement.get("bidSubmissionDeadline")),
        "dateOfAward": _text(procurement.get("dateOfAward")),
        "awardAmount": _text(procurement.get("awardAmount")),
        "advertisement": links.get("advertisement"),
        "contractAgreement": links.get("contractAgreement"),
        "noticeOfAward": links.get("noticeOfAward"),
        "noticeToProceed": links.get("noticeToProceed"),
        "programOfWork": links.get("programOfWork"),
        "engineeringDesign": links.get("engineeringDesign"),
        "latitude_1": d.get("latitude"),
        "longitude_1": d.get("longitude"),
        "coordinates": [
            {
                "componentId": c.get("componentId"),
                "description": c.get("description"),
                "latitude": c.get("latitude"),
                "longitude": c.get("longitude"),
                "source": c.get("source"),
                "locationVerified": c.get("locationVerified"),
            }
            for c in d.get("coordinates") or []
        ],
        "totalImages": images.get("totalImages"),
        "latestImageDate": _text(images.get("latestImageDate")),
        "hasImages": images.get("hasImages"),
    }
    assert tuple(record) == RAW_COLUMNS
    return record


# A project's statuses once work has started, and the first year DPWH's photos are normally there.
STARTED = ("On-Going", "Completed", "Terminated")
PHOTOS_FROM = "2020"

# The fields DPWH normally fills on a started project: one left empty is a red flag.
FILLED = (
    ("abc", "no approved budget is recorded"),
    ("awardAmount", "no contract amount is recorded"),
    ("contractor", "no contractor is recorded"),
    ("dateOfAward", "no award date is recorded"),
    ("advertisementDate", "no advertisement date is recorded"),
    ("bidSubmissionDeadline", "no bid deadline is recorded"),
    ("contractEffectivityDate", "no effectivity date is recorded"),
    ("startDate", "no start date is recorded"),
    ("expiryDate", "no expiry date is recorded"),
    ("bidders", "no bidder is listed"),
    ("advertisement", "no link to the invitation to bid"),
    ("contractAgreement", "no link to the contract agreement"),
    ("noticeOfAward", "no link to the notice of award"),
    ("noticeToProceed", "no link to the notice to proceed"),
)


def data_gaps(record: dict) -> list[dict]:
    """What DPWH's record (flattened) leaves empty, zero, or never marked, each by its field, in
    plain words. `flag` names the red flag a gap raises (ADR 0069): a field DPWH normally fills on
    a started project (`missing_data`), or no photos on a started project of 2020 or later
    (`no_photos`). The others, fields DPWH never fills or a project not yet started, raise none."""
    gaps: list[dict] = []

    def empty(value: Any) -> bool:
        return value is None or value == [] or (isinstance(value, str) and not value.strip())

    def gap(field: str, note: str, flag: str | None = None) -> None:
        gaps.append({"field": field, "note": note, "flag": flag})

    status = record.get("status")
    started = status in STARTED
    if status != "For Procurement":
        for field, note in FILLED:
            if empty(record.get(field)):
                gap(field, note, "missing_data" if started else None)
    if status == "Completed" and empty(record.get("completionDate")):
        gap("completionDate", "marked completed, with no completion date", "missing_data")
    if status != "For Procurement" and not record.get("totalImages"):
        recent = str(record.get("infraYear") or "") >= PHOTOS_FROM
        gap("totalImages", "no photos of the project", "no_photos" if started and recent else None)
    if not record.get("amountPaid"):
        gap("amountPaid", "no amount paid is recorded (it is 0 or empty)")
    if status in ("Terminated", "Not Yet Started") and empty(record.get("nysReason")):
        gap("nysReason", "no reason is recorded")
    for field, what in (
        ("programOfWork", "program of work"),
        ("engineeringDesign", "engineering design"),
    ):
        if empty(record.get(field)):
            gap(field, f"no link to the {what}")
    if not record.get("isVerifiedByDpwh"):
        gap("isVerifiedByDpwh", "not marked as verified by DPWH")
    points = [c.get("coordinates") or {} for c in record.get("components") or []]
    if any(p.get("latitude") is not None for p in points) and not any(
        p.get("locationVerified") for p in points
    ):
        gap("components[].coordinates.locationVerified", "no location is marked verified")
    return gaps


def _normal(value: Any, key: str = "") -> Any:
    """One way of writing each value, whether it came from the API's JSON or the snapshot."""
    if value is None or isinstance(value, bool):
        return value
    if key == "nysReason" and isinstance(value, str):
        try:
            return _normal(json.loads(value))
        except ValueError:
            return value.strip()
    if isinstance(value, int):
        return value
    if isinstance(value, float | decimal.Decimal):
        number = float(value)  # exact: never rounded; 100.0 and 100 are the same number
        return int(number) if number.is_integer() else number
    if isinstance(value, dt.date):  # dates and times (a datetime is a date too)
        return value.isoformat()
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        return {k: _normal(v, k) for k, v in sorted(value.items())}
    if isinstance(value, list | tuple):
        return [_normal(v) for v in value]
    return str(value)


def comparable(record: dict) -> dict:
    """The record's fingerprinted columns, each written one way."""
    return {k: _normal(record.get(k), k) for k in RAW_COLUMNS if k not in NOT_FINGERPRINTED}


def fingerprint(record: dict) -> str:
    text = json.dumps(comparable(record), sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def differences(imported: dict, current: dict) -> list[str]:
    """The fingerprinted columns where an imported record differs from the current one."""
    a, b = comparable(imported), comparable(current)
    return [k for k in a if a[k] != b[k]]


# A list page's summary (`/projects?page=…`): the fields that change only when the project does.
# Left out: the livestream, the report count, and whether a satellite image exists.
SUMMARY_LEFT_OUT = {
    "isLive", "livestreamUrl", "livestreamVideoId", "livestreamDetectedAt", "reportCount",
    "hasSatelliteImage",
}  # fmt: skip


def summary_fingerprint(summary: dict) -> str:
    """A project's list summary, written one way and hashed: a fetch fetches the project whole
    only when this differs from the last one seen (ADR 0050)."""
    kept = {k: _normal(v, k) for k, v in sorted(summary.items()) if k not in SUMMARY_LEFT_OUT}
    text = json.dumps(kept, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()
