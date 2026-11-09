"""A project's full record as the map's card reads it (docs/public-data.md, details chunks),
built by the map's export (apps/pipeline) and by the admin screen's runs (apps/api)."""

import datetime as dt
import decimal

CATEGORY_GROUPS = [
    "Buildings and Facilities",
    "Roads",
    "Flood Control and Drainage",
    "Bridges",
    "Water Provision and Storage",
    "Other",
]
# The DPWH statuses (projects.bin status is the index); the ledger has no other value.
STATUSES = ["For Procurement", "Not Yet Started", "On-Going", "Completed", "Terminated"]
# Bands by the number of different kinds of red flag (ADR 0025): 0, 1–2, 3 or more.
BANDS = ["Nothing unusual", "A few red flags", "Worth a closer look"]

PROJECT_FIELDS = (
    "contract_id", "description", "category", "status", "procurement_status", "infra_year",
    "program_name", "source_of_funds", "budget", "abc", "award_amount", "advertisement_date",
    "bid_submission_deadline", "date_of_award", "contract_effectivity_date", "start_date",
    "completion_date", "expiry_date", "progress", "contractor_raw", "contractor_ids",
    "office_region", "office", "location_method", "contract_agreement_url", "notice_of_award_url",
    "notice_to_proceed_url", "advertisement_url", "has_images", "total_images", "report_count",
    "red_flags",
)  # fmt: skip
PROVENANCE = ("source", "snapshot_id", "retrieved_at")  # last in each record, as in the ledger
SITE_FIELDS = (
    "position", "component_id", "description", "infra_type", "type_of_work", "region_label",
    "province_label", "latitude", "longitude", "psgc_barangay", "psgc_municipality",
    "psgc_province", "psgc_region", "placed_level", "placed_by", "water_m",
)  # fmt: skip
BIDDER_FIELDS = ("bidder_name", "pcab_id", "participation", "is_winner")


def plain(value):
    """A ledger value as JSON: decimals as numbers, dates as YYYY-MM-DD, times in ISO form. The
    ledger's times are UTC without a zone, so they are marked UTC."""
    if isinstance(value, decimal.Decimal):
        return float(value)
    if isinstance(value, dt.datetime):
        return (value if value.tzinfo else value.replace(tzinfo=dt.UTC)).isoformat()
    if isinstance(value, dt.date):
        return value.isoformat()
    if isinstance(value, list):
        return [plain(v) for v in value]
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    return value


def category_group(category: str | None) -> str:
    """Group the messy raw category (184 values in the real data) by its leading word."""
    first = (category or "").split(":")[0].split(",")[0].strip().lower()
    for group in CATEGORY_GROUPS[:-1]:
        if first and group.lower().startswith(first.split()[0]):
            return group
    return "Other"


def band(kinds: int) -> int:
    """The band (index into BANDS) for a number of different kinds of red flag."""
    return 0 if kinds == 0 else 1 if kinds <= 2 else 2


def project_record(project: dict, sites: list[dict], bidders: list[dict]) -> dict:
    """One project's full record, as the card reads it (a details chunk's entry)."""
    codes = [f["code"] for f in project["red_flags"]]
    record = {k: plain(project[k]) for k in PROJECT_FIELDS}
    record["category_group"] = category_group(project["category"])
    record["band"] = band(len(set(codes)))
    record["sites"] = plain(sites)
    record["bidders"] = plain(bidders)
    record.update({k: plain(project[k]) for k in PROVENANCE})
    return record


# Where a site's pin is (the map's sites table, `water`): an index into WATER, or NO_PIN.
WATER = ["land", "municipal_waters", "far_offshore"]
NO_PIN = 255


def water(site: dict) -> int:
    """Where the pin is: on land, in municipal waters, or far offshore, or no pin."""
    if site["latitude"] is None or site["longitude"] is None:
        return NO_PIN
    if site["placed_by"] == "coordinates":
        return WATER.index("land")
    if site["placed_by"] == "municipal_waters":
        return WATER.index("municipal_waters")
    return WATER.index("far_offshore")  # coordinates beyond 15 km count at labels (ADR 0024)


def published_entry(record: dict) -> dict:
    """A project as an administrator publishes it (ADR 0029, docs/public-data.md): its full
    record, its row in the map's projects table, and its sites with places by PSA code (the web
    app finds each code in its place lists)."""
    return {
        "format": 1,
        "record": record,
        "row": {
            "award": record["award_amount"],
            "red_flags": sorted({f["code"] for f in record["red_flags"]}),
            "band": record["band"],
            "category_group": record["category_group"],
            "status": record["status"],
        },
        "sites": [
            {
                "lng": site["longitude"],
                "lat": site["latitude"],
                "water": water(site),
                "barangay": site["psgc_barangay"],
                "municipality": site["psgc_municipality"],
                "province": site["psgc_province"],
                "region": site["psgc_region"],
            }
            for site in record["sites"]
        ],
    }
