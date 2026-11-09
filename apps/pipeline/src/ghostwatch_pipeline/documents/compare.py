"""Comparing a document's facts with the record (spec step 4): code, not AI (ADR 0002). Each
disagreement is a document red flag, in the same shape as the ledger's: the record's field, what
the record says (`value`), what the document says (`found`), and the passage (`quote`). A fact the
document doesn't state raises nothing; neither does a place the rules can't recognize."""

import json
import re
from dataclasses import dataclass
from datetime import date
from functools import cache
from pathlib import Path

import duckdb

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


@cache
def _places(path: Path) -> tuple[dict[str, str], dict[str, str]]:
    """PSGC code -> official name, for provinces and for cities and municipalities."""
    places = json.loads(path.read_text(encoding="utf-8"))
    provinces = {p["psgc"]: p["name"] for p in places["provinces"]}
    municipalities = {m["psgc"]: m["name"] for m in places["municipalities"]}
    return provinces, municipalities


def load_records(snapshot: Path, places: Path, ids: list[str]) -> dict[str, Record]:
    provinces, municipalities = _places(places)
    con = duckdb.connect()
    con.execute("create temp table wanted (contract_id varchar)")
    con.executemany("insert into wanted values (?)", [[i] for i in ids])
    rows = con.execute(
        """
        select p.contract_id, any_value(p.contractor_raw), any_value(p.award_amount)::double,
               any_value(p.date_of_award), any_value(p.contract_effectivity_date),
               any_value(p.start_date), any_value(p.completion_date), any_value(p.provinces),
               list(distinct c.psgc_province) filter (where c.psgc_province is not null),
               list(distinct c.psgc_municipality) filter (where c.psgc_municipality is not null),
               list(distinct c.province_label) filter (where c.province_label is not null)
        from read_parquet(?) p
        join wanted using (contract_id)
        left join read_parquet(?) c using (contract_id)
        group by p.contract_id
        """,
        [str(snapshot / "projects.parquet"), str(snapshot / "components.parquet")],
    ).fetchall()
    records = {}
    for row in rows:
        names = {provinces[c] for c in (row[7] or []) + (row[8] or []) if c in provinces}
        keyed = {place_key(name): name for name in names}
        for label in row[10] or []:
            keyed.setdefault(place_key(label), label.title())
        records[row[0]] = Record(
            contract_id=row[0],
            contractor_raw=row[1],
            award_amount=row[2],
            dates={
                "date_of_award": row[3],
                "contract_effectivity_date": row[4],
                "start_date": row[5],
                "completion_date": row[6],
            },
            provinces=keyed,
            municipalities={
                place_key(municipalities[c]): municipalities[c]
                for c in row[9] or []
                if c in municipalities
            },
        )
    return records


def _flag(code: str, field: str, value, found, quote: str | None) -> dict:
    return {
        "code": code,
        "field": field,
        "value": None if value is None else str(value),
        "found": None if found is None else str(found),
        "quote": quote,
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


def compare(doc_type: str, facts: dict, text: str, record: Record, places: Path) -> list[dict]:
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
    provinces, municipalities = _places(places)
    province = get("province")
    if province and record.provinces and _stated_for_the_works(province["value"], text, scope):
        key = place_key(province["value"])
        names = set(PROVINCE_ALIASES.get(key, []))
        if key in {place_key(name) for name in provinces.values()}:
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
        known = {place_key(name) for name in municipalities.values()}
        if key in known and key not in record.municipalities:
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
