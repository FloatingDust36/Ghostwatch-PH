"""Comparing a document's facts with the record (spec step 4): code, not AI (ADR 0002). Each
disagreement is a document red flag, in the same shape as the ledger's: the record's field, what
the record says (`value`), what the document says (`found`), and the passage (`quote`). A fact the
document doesn't state raises nothing; neither does a place the rules can't recognize."""

import re
from dataclasses import dataclass, field
from datetime import date

ID_PATTERN = re.compile(r"\d{2}[A-Z]{1,2}\d{4,5}")
AMOUNT_TOLERANCE = 0.01  # 1%
DATE_TOLERANCE = 30  # days

# Names documents use for official (PSGC) province names.
PROVINCE_ALIASES = {
    "north cotabato": ["cotabato"],
    "western samar": ["samar"],
    "compostela valley": ["davao de oro"],
    "mt province": ["mountain province"],
    "maguindanao": ["maguindanao del norte", "maguindanao del sur"],
    "davao": ["davao del norte"],
}
GENERIC_WORDS = {
    "and", "the", "of", "construction", "constructions", "builders", "builder", "supply",
    "supplies", "enterprise", "enterprises", "corporation", "corp", "inc", "incorporated", "co",
    "company", "general", "contractor", "contractors", "trading", "development", "services",
    "engineering", "jv", "joint", "venture", "ltd", "opc",
}  # fmt: skip


@dataclass(frozen=True)
class Record:
    contract_id: str
    contractor_raw: str | None
    award_amount: float | None
    dates: dict[str, date | None]
    # place_key -> the official name (for showing)
    provinces: dict[str, str]
    municipalities: dict[str, str]


def place_key(name: str) -> str:
    """'City of Kidapawan', 'KIDAPAWAN CITY' and 'Kidapawan' all become 'kidapawan'."""
    name = re.sub(r"\(.*?\)", " ", name.casefold())
    name = name.replace("ñ", "n").replace("sta.", "santa ").replace("sto.", "santo ")
    name = re.sub(
        r"\b(city of|municipality of|province of|city|municipality|province)\b", " ", name
    )
    name = re.sub(r"[^a-z0-9 ]", " ", name)
    return re.sub(r"\s+", " ", name).strip()


@dataclass(frozen=True)
class PlaceIndex:
    """The map's place lists (its places.json), by PSA code and by place_key name."""

    provinces: dict[str, str]  # PSA code -> official name
    municipalities: dict[str, str]
    province_keys: frozenset[str] = field(default=frozenset())
    municipality_keys: frozenset[str] = field(default=frozenset())


def place_index(places: dict) -> PlaceIndex:
    """From the map's places.json (its "provinces" and "municipalities" lists)."""
    provinces = {p["psgc"]: p["name"] for p in places["provinces"]}
    municipalities = {m["psgc"]: m["name"] for m in places["municipalities"]}
    return PlaceIndex(
        provinces,
        municipalities,
        frozenset(place_key(n) for n in provinces.values()),
        frozenset(place_key(n) for n in municipalities.values()),
    )


def _as_date(value) -> date | None:
    if value is None or isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def record_from(project: dict, index: PlaceIndex) -> Record:
    """The record's facts to compare with: from a project as the map's card reads it (the
    ledger's fields, with its components as `sites`)."""
    sites = project.get("sites") or []
    codes = [*(project.get("provinces") or []), *(s.get("psgc_province") for s in sites)]
    names = {index.provinces[c] for c in codes if c in index.provinces}
    keyed = {place_key(name): name for name in names}
    for site in sites:
        if site.get("province_label"):
            keyed.setdefault(place_key(site["province_label"]), site["province_label"].title())
    award = project.get("award_amount")
    return Record(
        contract_id=project["contract_id"],
        contractor_raw=project.get("contractor_raw"),
        award_amount=None if award is None else float(award),
        dates={
            name: _as_date(project.get(name))
            for name in (
                "date_of_award",
                "contract_effectivity_date",
                "start_date",
                "completion_date",
            )
        },
        provinces=keyed,
        municipalities={
            place_key(index.municipalities[c]): index.municipalities[c]
            for c in {s.get("psgc_municipality") for s in sites}
            if c in index.municipalities
        },
    )


def _flag(code: str, field: str, value, found, quote: str | None) -> dict:
    return {
        "code": code,
        "field": field,
        "value": None if value is None else str(value),
        "found": None if found is None else str(found),
        "quote": quote,
        "by": "rules",
    }


def _firm_words(name: str) -> set[str]:
    name = re.sub(r"\(.*?\)", " ", name.casefold()).replace("&", " and ")
    words = re.findall(r"[a-z0-9]+", name)
    return {w for w in words if w not in GENERIC_WORDS} or set(words)


def same_firm(document: str, record: str) -> bool:
    """The document's contractor is the record's, or one of a joint venture's partners."""
    found = _firm_words(document)
    for part in [record, *record.split(" / ")]:
        words = _firm_words(part)
        if not words or not found:
            continue
        if found <= words or words <= found or len(found & words) / len(found | words) >= 0.5:
            return True
    return False


def _stated_for_the_works(value: str, text: str, scope: str | None) -> bool:
    """A place counts only from the contract's name or a location line: documents also carry the
    contractor's and the office's addresses, which say nothing about where the works are."""
    key = place_key(value)
    if not key:
        return False
    if scope and key in place_key(scope):
        return True
    return any(
        "location" in line.casefold() and key in place_key(line) for line in text.splitlines()
    )


def _date(value: str) -> date | None:
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


# Which record dates each document's dates are compared with. A contract agreement's own date is
# when it was signed, not the award, so it isn't compared.
DATE_FIELDS = {
    ("notice_of_award", "date_of_award"): ("date_of_award",),
    ("notice_to_proceed", "notice_to_proceed_date"): ("contract_effectivity_date", "start_date"),
    ("contract_agreement", "start_date"): ("start_date",),
    ("contract_agreement", "completion_date"): ("completion_date",),
    ("notice_to_proceed", "start_date"): ("start_date",),
    ("notice_to_proceed", "completion_date"): ("completion_date",),
}


def compare(doc_type: str, facts: dict, text: str, record: Record, index: PlaceIndex) -> list[dict]:
    def get(name: str) -> dict:
        return facts.get(name) or {}

    contract_id = get("contract_id").get("value")
    if isinstance(contract_id, str):
        compact = re.sub(r"[\s-]", "", contract_id).upper()
        if ID_PATTERN.fullmatch(compact) and compact != record.contract_id.upper():
            # Linked to this project, but written for another contract.
            quote = get("contract_id").get("quote")
            return [_flag("doc_unreadable", "contract_id", record.contract_id, compact, quote)]

    flags: list[dict] = []
    contractor = get("contractor")
    if (
        doc_type != "advertisement"
        and contractor
        and record.contractor_raw
        and not same_firm(contractor["value"], record.contractor_raw)
    ):
        flags.append(
            _flag(
                "doc_contractor_mismatch",
                "contractor_raw",
                record.contractor_raw,
                contractor["value"],
                contractor["quote"],
            )
        )

    amount = get("contract_amount")
    if (
        doc_type != "advertisement"
        and amount
        and record.award_amount
        and abs(amount["value"] - record.award_amount) > AMOUNT_TOLERANCE * record.award_amount
    ):
        flags.append(
            _flag(
                "doc_amount_mismatch",
                "award_amount",
                f"{record.award_amount:.2f}",
                f"{amount['value']:.2f}",
                amount["quote"],
            )
        )

    scope = get("scope").get("value")
    province = get("province")
    if province and record.provinces and _stated_for_the_works(province["value"], text, scope):
        key = place_key(province["value"])
        names = set(PROVINCE_ALIASES.get(key, []))
        if key in index.province_keys:
            names.add(key)
        if names and not names & record.provinces.keys():
            flags.append(
                _flag(
                    "doc_location_mismatch",
                    "provinces",
                    ", ".join(sorted(record.provinces.values())),
                    province["value"],
                    province["quote"],
                )
            )
    municipality = get("municipality")
    if (
        municipality
        and record.municipalities
        and _stated_for_the_works(municipality["value"], text, scope)
    ):
        key = place_key(municipality["value"])
        if key in index.municipality_keys and key not in record.municipalities:
            flags.append(
                _flag(
                    "doc_location_mismatch",
                    "components[].psgc_municipality",
                    ", ".join(sorted(record.municipalities.values())),
                    municipality["value"],
                    municipality["quote"],
                )
            )

    for (kind, fact), fields in DATE_FIELDS.items():
        if kind != doc_type or not get(fact):
            continue
        found = _date(get(fact)["value"])
        known = [d for f in fields if (d := record.dates.get(f))]
        if found and known and all(abs((found - d).days) > DATE_TOLERANCE for d in known):
            flags.append(
                _flag(
                    "doc_date_mismatch",
                    fields[0],
                    known[0].isoformat(),
                    found.isoformat(),
                    get(fact)["quote"],
                )
            )
    return flags


PLACE_WORDS = re.compile(
    r"\b(province|municipality|city|barangay|location|located|place|town)\b", re.IGNORECASE
)


def _places_named(text: str, index: PlaceIndex) -> set[str]:
    """The province, city, and municipality names (place_key form) that appear in a text."""
    words = f" {place_key(text)} "
    names = index.province_keys | index.municipality_keys | set(PROVINCE_ALIASES)
    return {n for n in names if n and f" {n} " in words}


def check_ai_flags(flags: list[dict], record: Record, index: PlaceIndex) -> list[dict]:
    """The AI's own flags, less the scope flags that only name the record's own places another
    way ("Cotabato" for "North Cotabato"): the code knows those are the same (ADR 0030)."""
    known = set(record.provinces) | set(record.municipalities)
    for names in PROVINCE_ALIASES.values():
        if known & set(names):
            known |= {alias for alias, same in PROVINCE_ALIASES.items() if same == names}
    kept = []
    for flag in flags:
        if flag["code"] == "doc_scope_mismatch" and PLACE_WORDS.search(flag.get("found") or ""):
            named = _places_named(flag.get("quote") or "", index)
            if named and named <= known:
                continue
        kept.append(flag)
    return kept
