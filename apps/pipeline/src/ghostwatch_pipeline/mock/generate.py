"""Generate the mock public dataset described in the A13 spec ("Mock dataset").

Distributions come from profile.json (measured on the real snapshot); geography from the real
barangay boundaries; every name, ID, document link, and risk result is fictional.

Where a project is built comes from its sites, and the office that handles it is kept apart
(ADR 0015): a contract can have several sites, several parts at one spot, or none at all.
"""

import datetime as dt
import difflib
import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ghostwatch_pipeline.mock import names
from ghostwatch_pipeline.mock.geography import REGION_LABELS, Geography
from ghostwatch_pipeline.publish import format as fmt

PROFILE = Path(__file__).with_name("profile.json")
SEED = 20261016
SNAPSHOT_ID = "mock-2026-10-16"
GENERATED_AT = "2026-10-16T00:00:00Z"
SNAPSHOT_DATE = dt.date(2026, 1, 22)  # the real snapshot's as-of date; nothing completes after it
DOCUMENT_HOST = "https://documents.mock.invalid"  # reserved TLD: never resolves (RFC 2606)
CENTRAL_OFFICE = "Central Office"
PROCUREMENT = "For Procurement"

WORKS = {
    "Roads": [
        "CONSTRUCTION OF ROAD",
        "REHABILITATION OF ROAD",
        "WIDENING OF NATIONAL ROAD",
        "CONCRETING OF FARM-TO-MARKET ROAD",
        "ASPHALT OVERLAY OF NATIONAL ROAD",
        "CONSTRUCTION OF ROAD SLOPE PROTECTION",
        "PREVENTIVE MAINTENANCE OF ROAD",
    ],
    "Buildings and Facilities": [
        "CONSTRUCTION OF MULTI-PURPOSE BUILDING",
        "CONSTRUCTION OF 2-STOREY 4-CLASSROOM SCHOOL BUILDING",
        "REPAIR/REHABILITATION OF SCHOOL BUILDING",
        "CONSTRUCTION OF COVERED COURT",
        "CONSTRUCTION OF BARANGAY HEALTH STATION",
        "CONSTRUCTION OF EVACUATION CENTER",
    ],
    "Flood Control and Drainage": [
        "CONSTRUCTION OF FLOOD MITIGATION STRUCTURE",
        "CONSTRUCTION OF REVETMENT",
        "CONSTRUCTION OF DRAINAGE SYSTEM",
        "CONSTRUCTION OF RIVERBANK PROTECTION",
        "DESILTING OF DRAINAGE CANAL",
        "CONSTRUCTION OF SEAWALL",
    ],
    "Bridges": [
        "CONSTRUCTION OF BRIDGE",
        "RETROFITTING OF BRIDGE",
        "REHABILITATION OF BRIDGE",
        "WIDENING OF BRIDGE",
        "CONSTRUCTION OF FOOTBRIDGE",
    ],
    "Water Provision and Storage": [
        "CONSTRUCTION OF WATER SYSTEM",
        "CONSTRUCTION OF RAINWATER COLLECTOR",
        "CONSTRUCTION OF WATER SUPPLY SYSTEM, LEVEL II",
        "INSTALLATION OF WATER SUPPLY SYSTEM",
    ],
    "Other": [
        "LOCAL PROGRAM: LOCAL INFRASTRUCTURE PROGRAM - MULTI PURPOSE FACILITIES",
        "CONSTRUCTION OF MULTI-PURPOSE BUILDING",
        "CONSTRUCTION OF ROAD",
        "REPAIR OF PUBLIC FACILITY",
    ],
}
TYPES_OF_WORK = {  # a component's typeOfWork, in DPWH's style
    "Roads": [
        "Construction of Concrete Road",
        "Rehabilitation of Concrete Road",
        "Construction of Drainage Structure along Road",
        "Construction of Road Slope Protection Structure",
        "Asphalt Overlay of Road",
    ],
    "Buildings and Facilities": [
        "Construction of Multi-Purpose Building",
        "Construction of School Building",
        "Repair of School Building",
        "Construction of Covered Court",
        "Construction of Health Station",
    ],
    "Flood Control and Drainage": [
        "Construction of Flood Mitigation Structure",
        "Construction of Revetment",
        "Construction of Drainage Structure",
        "Construction of Dike",
        "Desilting of Drainage Canal",
    ],
    "Bridges": [
        "Construction of Concrete Bridge",
        "Retrofitting of Bridge",
        "Rehabilitation of Bridge",
        "Widening of Bridge",
    ],
    "Water Provision and Storage": [
        "Construction of Rain Water Collector",
        "Construction of Water System",
        "Installation of Water Supply System",
    ],
    "Other": [
        "Construction of Multi-Purpose Facility",
        "Repair of Public Facility",
        "Construction of Concrete Road",
    ],
}
TYPICAL_DAYS = {  # median construction time by category group
    "Roads": 180,
    "Buildings and Facilities": 150,
    "Flood Control and Drainage": 200,
    "Bridges": 240,
    "Water Provision and Storage": 120,
    "Other": 150,
}
DOCUMENTS = ["contract_agreement", "notice_of_award", "notice_to_proceed", "advertisement"]

# Signal rates for the planted signals (the rest emerge from the data).
NEAR_CEILING_RATE = 0.12
FAST_FINISH_RATE = 0.035
NEAR_DUPLICATE_RATE = 0.025
NEAR_DUPLICATE_MIN = 0.85  # similarity below this is not a near-duplicate
DOC_MISMATCH_RATE = 0.015
# Planted: projects whose sites in one town carry another province's label (the real snapshot's
# labels and map points name different regions for 0.9% of projects).
LABEL_MISMATCH_RATE = 0.01
# A multi-site contract's other sites: same town as the first, else the same province, and
# rarely another province of the same region.
SAME_TOWN_RATE = 0.6
OTHER_PROVINCE_RATE = 0.02
MAX_EXTRA_COMPONENTS = 8  # the profile's "12" means 12 or more
# Concentration: one contractor's share of an office's awarded projects.
CONCENTRATION_SHARE = 0.25
CONCENTRATION_MIN_PROJECTS = 30
# Score model (mock only): logistic over the signals that fired.
SIGNAL_WEIGHTS = {
    "few_bidders": 0.9,
    "near_ceiling": 1.0,
    "fast_finish": 1.6,
    "near_duplicate": 1.3,
    "concentration": 0.8,
    "doc_mismatch": 1.9,
    "location_mismatch": 0.7,
}
SCORE_INTERCEPT = -2.2
SCORE_NOISE = 0.4
BAND_THRESHOLDS = (0.25, 0.5)


@dataclass
class Result:
    snapshot: fmt.Snapshot
    stats: dict


def load_profile(path: Path = PROFILE) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


_DRAW_TABLES: dict[int, tuple[dict, list[str], np.ndarray]] = {}


def _draw(rng: np.random.Generator, distribution: dict[str, int], size: int) -> list[str]:
    # The same distributions are drawn from once per project; build each table once.
    table = _DRAW_TABLES.get(id(distribution))
    if table is None or table[0] is not distribution:
        weights = np.array(list(distribution.values()), dtype=float)
        table = (distribution, list(distribution), weights / weights.sum())
        _DRAW_TABLES[id(distribution)] = table
    _, keys, p = table
    return [keys[i] for i in rng.choice(len(keys), size=size, p=p)]


def _plain_town(name: str) -> str:
    """ "City of Malolos (Capital)" -> "MALOLOS CITY", as DPWH descriptions write it."""
    name = name.split(" (")[0]
    if name.startswith("City of "):
        name = name.removeprefix("City of ") + " City"
    return name.upper()


def _iso(day: dt.date | None) -> str | None:
    return day.isoformat() if day else None


def _days(rng: np.random.Generator, low: int, high: int) -> dt.timedelta:
    return dt.timedelta(days=int(rng.integers(low, high + 1)))


def generate(profile: dict, geo: Geography, count: int | None = None, seed: int = SEED) -> Result:
    rng = np.random.default_rng(seed)
    n = count or profile["projects"]
    region_names = [r.name for r in geo.regions]  # where projects are built, north to south
    office_names = list(profile["office_region"])  # who handles them, including Central Office
    missing = set(office_names) - set(region_names) - {CENTRAL_OFFICE}
    if missing:
        raise ValueError(f"profile regions with no geography: {sorted(missing)}")

    # --- What, who handles it, and where it is built ----------------------------------------
    office_region = np.array(
        [office_names.index(r) for r in _draw(rng, profile["office_region"], n)]
    )
    category = _draw(rng, profile["category"], n)
    group = [fmt.category_group(c) for c in category]
    status = _draw(rng, profile["status"], n)
    year = np.array([int(y) for y in _draw(rng, profile["infra_year"], n)])
    in_procurement = np.array([s == PROCUREMENT for s in status])

    # The first site's region, given the office: offices also build in neighboring regions
    # (BARMM, Negros Island Region), and the head office builds everywhere.
    site_regions: dict[str, dict[str, int]] = defaultdict(dict)
    for row in profile["site_region"]:
        if row["site"] in region_names:
            site_regions[row["office"]][row["site"]] = row["count"]
    first_region = np.empty(n, dtype=int)
    for o, name in enumerate(office_names):
        members = np.flatnonzero(office_region == o)
        fallback = {name: 1} if name in region_names else dict.fromkeys(region_names, 1)
        drawn = _draw(rng, site_regions.get(name) or fallback, len(members))
        first_region[members] = [region_names.index(r) for r in drawn]

    by_region = geo.barangays_in_region()
    base = np.empty(n, dtype=int)  # the first site's barangay; for procurement, the planned one
    for r in range(len(region_names)):
        members = np.flatnonzero(first_region == r)
        if len(members):
            base[members] = rng.choice(by_region[r], size=len(members))
    town = np.array([geo.barangays[b].parent for b in base])

    by_town: dict[int, list[int]] = defaultdict(list)
    by_province: dict[int, list[int]] = defaultdict(list)
    for k, b in enumerate(geo.barangays):
        by_town[b.parent].append(k)
        by_province[geo.towns[b.parent].parent].append(k)

    def nearby(b0: int) -> int:
        """Another site of the same contract: usually the same town or province."""
        t0 = geo.barangays[b0].parent
        p0 = geo.towns[t0].parent
        roll = rng.random()
        if roll < SAME_TOWN_RATE:
            pool = by_town[t0]
        elif roll < 1 - OTHER_PROVINCE_RATE:
            pool = by_province[p0]
        else:
            pool = by_region[geo.provinces[p0].parent]
        return int(rng.choice(pool))

    components = np.array([int(k) for k in _draw(rng, profile["components_per_project"], n)])
    many = components == 12
    components[many] += rng.integers(0, MAX_EXTRA_COMPONENTS + 1, int(many.sum()))
    components[in_procurement] = 0  # not yet bid: nothing says where it will be built
    one_spot = rng.random(n) < profile["sites"]["one_spot"]
    pinned = rng.random(n) < profile["sites"]["pinned"]

    # Another province with a town of the same name, for planted label mix-ups (President Roxas
    # is a town in both Capiz and Cotabato).
    provinces_by_town_name: dict[str, set[int]] = defaultdict(set)
    for t in geo.towns:
        provinces_by_town_name[_plain_town(t.name)].add(t.parent)

    # --- Offices and contractors ------------------------------------------------------------
    offices_by_region: dict[str, list[tuple[str, int]]] = defaultdict(list)
    for row in profile["offices"]:
        offices_by_region[row["region"]].append((row["office"], row["count"]))

    office_cache: dict[tuple[int, int], tuple[list[str], np.ndarray]] = {}

    def office_for(i: int) -> str:
        """A district office near the first site, or any of the office region's (or the head
        office's units) when none is named for that province or town."""
        key = (int(office_region[i]), int(town[i]))
        if key not in office_cache:
            options = offices_by_region[office_names[key[0]]]
            t = geo.towns[key[1]]
            prefixes = (geo.provinces[t.parent].name.lower(), _plain_town(t.name).lower())
            local = [o for o in options if o[0].lower().startswith(prefixes)] or options
            weights = np.array([c for _, c in local], dtype=float)
            office_cache[key] = ([d for d, _ in local], weights / weights.sum())
        choices, weights = office_cache[key]
        return choices[rng.choice(len(choices), p=weights)]

    office = [office_for(i) for i in range(n)]

    firms = names.contractors(max(n // 60, 50), rng)
    office_firms: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for name in sorted(set(office)):
        size = min(int(rng.integers(20, 61)), len(firms))
        pool = rng.choice(len(firms), size=size, replace=False)
        ranks = np.arange(1, len(pool) + 1)
        weights = 1.0 / ranks ** rng.uniform(0.3, 1.25)  # some offices concentrated, most not
        office_firms[name] = (pool, weights / weights.sum())

    # --- Money ------------------------------------------------------------------------------
    budget = np.round(np.clip(rng.lognormal(np.log(9.6e6), 1.40, n), 2e5, 2e9), 2)
    abc = np.round(budget * rng.uniform(0.985, 1.0, n), 2)
    near = rng.random(n) < NEAR_CEILING_RATE
    ratio = np.where(
        near,
        rng.uniform(0.9901, 0.99995, n),
        np.clip(1 - rng.lognormal(np.log(0.032), 0.45, n), 0.80, 0.9899),
    )
    award = np.round(abc * ratio, 2)

    bidder_dist = profile["bidders_per_project"]
    bidder_count = np.array([int(k) for k in _draw(rng, bidder_dist, n)])
    bidder_count[bidder_count == 8] += rng.integers(0, 7, int((bidder_count == 8).sum()))

    # --- Build records ----------------------------------------------------------------------
    rates = profile["rates"]
    others = 1 - profile["status"].get(PROCUREMENT, 0) / profile["projects"]
    award_date_missing = (rates["date_of_award_missing"] - (1 - others)) / others
    funds_by_year: dict[int, dict[str, int]] = defaultdict(dict)
    for source, c in profile["source_of_funds"].items():
        for y in range(2016, 2027):
            if str(y) in source:
                funds_by_year[y][source] = c

    records: list[dict] = []
    site_rows: dict[str, list[int]] = {
        "project": [],
        "barangay": [],
        "municipality": [],
        "province": [],
        "region": [],
    }
    to_pin: list[tuple[int, int, int, int]] = []  # (site row, project, site, barangay)
    mismatches: dict[int, dict] = {}  # planted label mix-ups, as location_mismatch signals
    durations = np.full(n, np.nan)  # actual days from start to completion, completed only
    fast = np.zeros(n, dtype=bool)
    winners: list[int | None] = []
    for i in range(n):
        cid = f"MOCK-{i + 1:06d}"
        g = group[i]
        b, t = geo.barangays[base[i]], geo.towns[town[i]]
        province = geo.provinces[t.parent]
        procurement = bool(in_procurement[i])

        # Distinct spots, each with its number of components.
        if components[i] == 0:
            spots: list[tuple[int, int]] = []
        elif components[i] == 1 or one_spot[i]:
            spots = [(int(base[i]), int(components[i]))]  # one build, possibly several parts
        else:
            spots = [(int(base[i]), 1)] + [
                (nearby(int(base[i])), 1) for _ in range(components[i] - 1)
            ]

        work = str(rng.choice(WORKS[g]))
        if rng.random() < 0.10:
            work += f" PHASE {['II', 'III', 'IV'][int(rng.integers(0, 3))]}"
        place_roll = rng.random()
        if len(spots) > 1:
            place = f" ({len(spots)} SITES), {province.name.upper()}"
        elif place_roll < 0.45:
            place = f", BRGY. {b.name.split(' (')[0].upper()}, {_plain_town(t.name)}, "
            place += province.name.upper()
        elif place_roll < 0.75:
            place = f", {_plain_town(t.name)}, {province.name.upper()}"
        else:
            place = ""
        description = (work + place)[:255]

        # Sites. Unpinned components can't be told apart, so those naming the same town (or,
        # naming none, the same province) are one site.
        if pinned[i]:
            level: str | None = "barangay"
        else:
            roll = rng.random()
            level = "barangay" if roll < 0.45 else "town" if roll < 0.75 else None
        merged: dict[object, list[int]] = {}  # key -> [barangay, components, spots]
        for spot_barangay, parts in spots:
            spot_town = geo.barangays[spot_barangay].parent
            if pinned[i]:
                key: object = len(merged)
            elif level:
                key = ("town", spot_town)
            else:
                key = ("province", geo.towns[spot_town].parent)
            entry = merged.setdefault(key, [spot_barangay, 0, 0])
            entry[1] += parts
            entry[2] += 1

        sites: list[dict] = []
        site_towns: list[int] = []
        for site_barangay, parts, spot_count in merged.values():
            sb = geo.barangays[site_barangay]
            st = geo.towns[sb.parent]
            sp = geo.provinces[st.parent]
            knows_town = bool(pinned[i]) or level is not None
            knows_barangay = bool(pinned[i]) or (level == "barangay" and spot_count == 1)
            town_name = st.name.split(" (")[0]
            if knows_barangay:
                where = f" at Brgy. {sb.name.split(' (')[0]}, {town_name}, {sp.name}"
            elif knows_town:
                where = f", {town_name}, {sp.name}"
            else:
                where = ""
            kinds = TYPES_OF_WORK[g]
            picks = rng.choice(len(kinds), size=parts, replace=parts > len(kinds))
            row = len(site_rows["project"])
            site_rows["project"].append(i)
            site_rows["barangay"].append(site_barangay if knows_barangay else fmt.NO_BARANGAY)
            site_rows["municipality"].append(sb.parent if knows_town else fmt.NO_MUNICIPALITY)
            site_rows["province"].append(st.parent)
            site_rows["region"].append(sp.parent)
            if pinned[i]:
                to_pin.append((row, i, len(sites), site_barangay))
            site_towns.append(sb.parent)
            sites.append(
                {
                    "region": region_names[sp.parent],
                    "province": sp.name.upper(),
                    "latitude": None,
                    "longitude": None,
                    "psgc_barangay": sb.psgc if knows_barangay else None,
                    "psgc_municipality": st.psgc if knows_town else None,
                    "psgc_province": sp.psgc,
                    "components": [
                        {
                            "description": f"{kinds[k]} - {work.capitalize()}{where}"[:255],
                            "type_of_work": kinds[k],
                        }
                        for k in picks
                    ],
                }
            )

        # A planted mix-up: one town's sites labelled with another province, preferably one that
        # has a town of the same name. The map point, and the place the sites count in, stay true.
        if pinned[i] and sites and rng.random() < LABEL_MISMATCH_RATE:
            target = site_towns[int(rng.integers(len(sites)))]
            true_province = geo.towns[target].parent
            twins = provinces_by_town_name[_plain_town(geo.towns[target].name)] - {true_province}
            candidates = sorted(twins) or [
                p for p in range(len(geo.provinces)) if p != true_province
            ]
            if candidates:
                wrong = geo.provinces[candidates[int(rng.integers(len(candidates)))]]
                hit = [j for j, st in enumerate(site_towns) if st == target]
                for j in hit:
                    sites[j]["province"] = wrong.name.upper()
                    sites[j]["region"] = region_names[wrong.parent]
                mismatches[i] = {
                    "code": "location_mismatch",
                    "sites": hit,
                    "field": "province",
                    "labelled": wrong.name,
                    "found": geo.provinces[true_province].name,
                    "by": "map point",
                }

        if not sites:
            location_method = "none"
        else:
            location_method = "coordinates" if pinned[i] else "text"

        # Dates
        if year[i] >= SNAPSHOT_DATE.year:
            advertised = dt.date(year[i], 1, 1) + _days(rng, 0, 15)
        else:
            advertised = dt.date(year[i], 1, 1) + _days(rng, 0, 300)
        deadline = advertised + _days(rng, 14, 28)
        awarded = effectivity = start = completion = expiry = None
        planned = int(rng.lognormal(np.log(TYPICAL_DAYS[g]), 0.5))
        if not procurement:
            awarded = deadline + _days(rng, 10, 60)
            effectivity = awarded + _days(rng, 5, 25)
            start = effectivity + _days(rng, 3, 14)
            actual = planned
            if status[i] == "Completed" and rng.random() < FAST_FINISH_RATE:
                actual = max(7, int(planned * rng.uniform(0.08, 0.22)))
                fast[i] = True
            completion = start + dt.timedelta(days=actual)
            expiry = start + dt.timedelta(days=planned) + _days(rng, 30, 120)
            if status[i] == "Completed":
                if completion > SNAPSHOT_DATE:  # finished before the snapshot: shift it earlier
                    shift = completion - SNAPSHOT_DATE + _days(rng, 1, 60)
                    advertised, deadline, awarded = (
                        advertised - shift,
                        deadline - shift,
                        awarded - shift,
                    )
                    effectivity, start = effectivity - shift, start - shift
                    completion, expiry = completion - shift, expiry - shift
                durations[i] = actual
            elif status[i] == "Terminated":
                completion = None

        progress = {
            "Completed": 100.0,
            "On-Going": round(float(rng.uniform(5, 95)), 2),
            "Terminated": round(float(rng.uniform(5, 70)), 2),
        }.get(status[i], 0.0)

        # Contractor and bidders
        bidders = []
        winner = None
        if not procurement:
            pool, weights = office_firms[office[i]]
            winner = int(pool[rng.choice(len(pool), p=weights)])
            losers = [int(x) for x in rng.choice(len(firms), size=bidder_count[i], replace=False)]
            entrants = [winner] + [x for x in losers if x != winner][: max(bidder_count[i] - 1, 0)]
            if bidder_count[i] == 0:
                entrants = []
            for k, firm in enumerate(entrants):
                name, pcab = firms[firm]
                bidders.append(
                    {
                        "bidder_name": f"{name} ({pcab})",
                        "pcab_id": pcab,
                        "participation": 100.0,
                        "is_winner": k == 0,
                    }
                )
        winners.append(winner)

        documents = {}
        for doc in DOCUMENTS:
            present = rng.random() < rates[f"{doc}_url"] and (
                not procurement or doc == "advertisement"
            )
            documents[f"{doc}_url"] = f"{DOCUMENT_HOST}/{doc}/{cid}/{cid}.pdf" if present else None

        has_images = not procurement and rng.random() < rates["has_images"] / others
        funds = funds_by_year.get(int(year[i])) or profile["source_of_funds"]

        records.append(
            {
                "contract_id": cid,
                "description": description,
                "category": category[i],
                "category_group": g,
                "status": status[i],
                "infra_year": int(year[i]),
                "program_name": None if procurement else _draw(rng, profile["program_name"], 1)[0],
                "source_of_funds": None if procurement else _draw(rng, funds, 1)[0],
                "budget": float(budget[i]),
                "abc": float(abc[i]),
                "award_amount": None if procurement else float(award[i]),
                "advertisement_date": _iso(advertised),
                "bid_submission_deadline": _iso(deadline),
                "date_of_award": None if rng.random() < award_date_missing else _iso(awarded),
                "contract_effectivity_date": _iso(effectivity),
                "start_date": _iso(start),
                "completion_date": _iso(completion),
                "expiry_date": _iso(expiry),
                "progress": progress,
                "contractor_raw": None
                if winner is None
                else f"{firms[winner][0]} ({firms[winner][1]})",
                "contractor_id": None if winner is None else firms[winner][1],
                "office_region": office_names[office_region[i]],
                "office": office[i],
                "location_method": location_method,
                "sites": sites,
                **documents,
                "has_images": bool(has_images),
                "total_images": int(1 + rng.poisson(11)) if has_images else 0,
                "report_count": None,  # not in the real snapshot
                "bidders": bidders,
                "risk": None,
                "source": "mock",
                "snapshot_id": SNAPSHOT_ID,
                "retrieved_at": GENERATED_AT,
            }
        )

    # Map points for the pinned sites, each inside its barangay.
    site_count = len(site_rows["project"])
    site_lng = np.full(site_count, np.nan)
    site_lat = np.full(site_count, np.nan)
    if to_pin:
        found = geo.sample_points(np.array([b for *_, b in to_pin]), rng)
        for (row, i, j, _), (lng, lat) in zip(to_pin, found, strict=True):
            site_lng[row], site_lat[row] = lng, lat
            records[i]["sites"][j]["longitude"] = float(lng)
            records[i]["sites"][j]["latitude"] = float(lat)

    # --- Signals ----------------------------------------------------------------------------
    signals: list[list[dict]] = [[] for _ in range(n)]
    scored = np.array([s != PROCUREMENT for s in status])

    for i in np.flatnonzero(scored):
        if len(records[i]["bidders"]) == 1:
            signals[i].append({"code": "few_bidders", "bidders": 1})
        share = award[i] / abc[i]
        if share >= 0.99:
            signals[i].append({"code": "near_ceiling", "award_to_abc": round(float(share), 4)})

    # Peers: same category group and the region where the (first site of the) project is built.
    peer_days: dict[tuple[str, int], list[float]] = defaultdict(list)
    for i in np.flatnonzero(~np.isnan(durations)):
        peer_days[(group[i], int(first_region[i]))].append(durations[i])
    medians = {key: float(np.median(days)) for key, days in peer_days.items()}
    for i in np.flatnonzero(~np.isnan(durations)):
        median = medians[(group[i], int(first_region[i]))]
        if durations[i] < 0.3 * median:
            signals[i].append(
                {
                    "code": "fast_finish",
                    "days": int(durations[i]),
                    "peer_median_days": round(median),
                    "peers": f"{group[i]}, {region_names[first_region[i]]}",
                }
            )

    seen: dict[tuple[str, str], list[int]] = defaultdict(list)
    for i in np.flatnonzero(scored):
        key = (office[i], group[i])
        if seen[key] and rng.random() < NEAR_DUPLICATE_RATE:
            j = seen[key][int(rng.integers(0, len(seen[key])))]
            base = records[j]["description"]
            copy = base.replace("CONSTRUCTION OF", "CONSTRUCTION/REHABILITATION OF", 1)
            if copy == base or rng.random() < 0.5:
                copy = base.removesuffix(" (CONTINUATION)") + " (CONTINUATION)"
            copy = copy[:255]
            similarity = round(difflib.SequenceMatcher(None, base, copy).ratio(), 2)
            # Near, not exact: exact copies are mostly benign budget labels (data-sources.md).
            if NEAR_DUPLICATE_MIN <= similarity < 1.0:
                records[i]["description"] = copy
                signals[i].append(
                    {
                        "code": "near_duplicate",
                        "similar_to": records[j]["contract_id"],
                        "similarity": similarity,
                    }
                )
        seen[key].append(i)

    wins: dict[str, dict[int, list[int]]] = defaultdict(lambda: defaultdict(list))
    for i, w in enumerate(winners):
        if w is not None:
            wins[office[i]][w].append(i)
    for area, by_firm in wins.items():
        total = sum(len(v) for v in by_firm.values())
        if total < CONCENTRATION_MIN_PROJECTS:
            continue
        for projects in by_firm.values():
            share = len(projects) / total
            if share < CONCENTRATION_SHARE:
                continue
            years = sorted(int(year[i]) for i in projects)
            for i in projects:
                signals[i].append(
                    {
                        "code": "concentration",
                        "share": round(share, 2),
                        "area": area,
                        "period": f"{years[0]}–{years[-1]}",
                    }
                )

    for i in np.flatnonzero(scored):
        if records[i]["notice_of_award_url"] and rng.random() < DOC_MISMATCH_RATE:
            factor = rng.uniform(0.85, 0.97) if rng.random() < 0.5 else rng.uniform(1.03, 1.15)
            signals[i].append(
                {
                    "code": "doc_mismatch",
                    "field": "award_amount",
                    "record_value": float(award[i]),
                    "document_value": round(float(award[i] * factor), 2),
                    "document": "notice_of_award",
                }
            )

    for i, mismatch in mismatches.items():
        if scored[i]:
            signals[i].append(mismatch)

    # --- Scores -----------------------------------------------------------------------------
    score = np.full(n, np.nan)
    band = np.full(n, fmt.NOT_SCORED, dtype=np.uint8)
    bits = np.zeros(n, dtype=np.uint16)
    noise = rng.normal(0, SCORE_NOISE, n)
    for i in np.flatnonzero(scored):
        order = {code: k for k, code in enumerate(fmt.SIGNALS)}
        signals[i].sort(key=lambda s: order[s["code"]])
        z = SCORE_INTERCEPT + noise[i] + sum(SIGNAL_WEIGHTS[s["code"]] for s in signals[i])
        score[i] = round(1 / (1 + np.exp(-z)), 3)
        band[i] = int(np.searchsorted(BAND_THRESHOLDS, score[i], side="right"))
        for s in signals[i]:
            bits[i] |= 1 << fmt.SIGNALS.index(s["code"])
        records[i]["risk"] = {
            "score": float(score[i]),
            "band": int(band[i]),
            "model_version": "mock",
            "signals": signals[i],
        }

    # --- Tables and places ------------------------------------------------------------------
    projects = {
        "award": np.array(
            [np.nan if r["award_amount"] is None else r["award_amount"] for r in records],
            dtype=np.float32,
        ),
        "signals": bits,
        "score": np.array([fmt.encode_score(None if np.isnan(s) else s) for s in score], np.uint8),
        "band": band,
        "category_group": np.array([fmt.CATEGORY_GROUPS.index(g) for g in group], np.uint8),
    }
    site_table = {
        "lng": site_lng.astype(np.float32),
        "lat": site_lat.astype(np.float32),
        "project": np.array(site_rows["project"], dtype=np.uint32),
        "barangay": np.array(site_rows["barangay"], dtype=np.uint16),
        "municipality": np.array(site_rows["municipality"], dtype=np.uint16),
        "province": np.array(site_rows["province"], dtype=np.uint8),
        "region": np.array(site_rows["region"], dtype=np.uint8),
    }

    def extent(area) -> dict:
        return {"center": list(area.center), "bbox": list(area.bbox)}

    places = {
        "regions": [
            {"name": r.name, "label": REGION_LABELS[r.name], **extent(r)} for r in geo.regions
        ],
        "provinces": [
            {"name": p.name, "region": p.parent, "psgc": p.psgc, **extent(p)} for p in geo.provinces
        ],
        "municipalities": [
            {"name": t.name, "province": t.parent, "psgc": t.psgc, **extent(t)} for t in geo.towns
        ],
    }
    if geo.country is not None:
        places["country"] = fmt.outline(geo.country)
    barangays = [
        {"name": b.name, "municipality": b.parent, "psgc": b.psgc, "center": list(b.center)}
        for b in geo.barangays
    ]

    snapshot = fmt.Snapshot(
        kind="mock",
        snapshot_id=SNAPSHOT_ID,
        generated_at=GENERATED_AT,
        sources=[
            {
                "name": "GhostWatch mock generator: fictional projects, contractors, and risk results",
                "url": None,
                "license": None,
                "retrieved_at": GENERATED_AT,
            },
            {
                "name": "Distributions measured on DPWH Transparency data (bettergovph snapshot)",
                "url": "https://huggingface.co/datasets/bettergovph/dpwh-transparency-data",
                "license": "CC0-1.0",
                "retrieved_at": profile["source"]["retrieved_at"],
            },
            {
                "name": "Philippines Subnational Administrative Boundaries "
                "(NAMRIA and PSA, published by OCHA)",
                "url": "https://data.humdata.org/dataset/cod-ab-phl",
                "license": "CC BY-IGO 3.0",
                "retrieved_at": "2026-10-17",
            },
            {
                "name": "Philippine Standard Geographic Code, 3rd quarter 2026 (PSA)",
                "url": "https://psa.gov.ph/classification/psgc",
                "license": "Acknowledgement of the PSA as the source",
                "retrieved_at": "2026-10-17",
            },
        ],
        regions=region_names,
        projects=projects,
        sites=site_table,
        records=records,
        places=places,
        barangays=barangays,
        barangay_outlines=[fmt.outline(shape) for shape in geo.shapes],
        municipality_outlines=_municipality_outlines(geo),
        region_outlines=[None if s is None else fmt.outline(s) for s in geo.area_shapes("region")],
        province_outlines=[
            None if s is None else fmt.outline(s) for s in geo.area_shapes("province")
        ],
        borders=geo.borders(),
    )
    return Result(snapshot, _stats(records, projects, site_table))


def _municipality_outlines(geo: Geography) -> list[dict | None] | None:
    """Each town's full-detail outline, with its barangays at full detail when they're known."""
    if geo.town_shapes is None:
        return None
    members: dict[int, list[int]] = {}
    for b, barangay in enumerate(geo.barangays):
        members.setdefault(barangay.parent, []).append(b)
    detail = geo.barangay_detail
    outlines = []
    for t, shape in enumerate(geo.town_shapes):
        if shape is None:
            outlines.append(None)
            continue
        entry = fmt.outline(shape)
        if detail is not None:
            entry["barangays"] = [
                {"barangay": b, **fmt.outline(detail[b])}
                for b in members.get(t, [])
                if detail[b] is not None and not detail[b].is_empty
            ]
        outlines.append(entry)
    return outlines


def _stats(records: list[dict], points: dict[str, np.ndarray], sites: dict) -> dict:
    n = len(records)

    def share(test) -> float:
        return round(sum(1 for r in records if test(r)) / n, 4)

    scored = points["band"] != fmt.NOT_SCORED
    return {
        "projects": n,
        "sites": len(sites["project"]),
        "mapped": share(lambda r: r["location_method"] == "coordinates"),
        "several_sites": share(lambda r: len(r["sites"]) > 1),
        "no_sites": share(lambda r: not r["sites"]),
        "award_missing": share(lambda r: r["award_amount"] is None),
        "award_date_missing": share(lambda r: r["date_of_award"] is None),
        "contractor_missing": share(lambda r: r["contractor_raw"] is None),
        "bands": {
            fmt.BANDS[b]: round(float((points["band"][scored] == b).mean()), 4) for b in range(3)
        },
        "signals": {
            code: round(float(((points["signals"] >> k) & 1).astype(bool).mean()), 4)
            for k, code in enumerate(fmt.SIGNALS)
        },
    }
