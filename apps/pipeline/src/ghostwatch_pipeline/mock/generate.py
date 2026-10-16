"""Generate the mock public dataset described in the A13 spec ("Mock dataset").

Distributions come from profile.json (measured on the real snapshot); geography from the real
barangay boundaries; every name, ID, document link, and risk result is fictional.
"""

import datetime as dt
import difflib
import json
from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from ghostwatch_pipeline.mock import names
from ghostwatch_pipeline.mock.geography import Geography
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


def _draw(rng: np.random.Generator, distribution: dict[str, int], size: int) -> list[str]:
    keys = list(distribution)
    weights = np.array(list(distribution.values()), dtype=float)
    return [keys[i] for i in rng.choice(len(keys), size=size, p=weights / weights.sum())]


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
    region_names = [r.name for r in geo.regions] + [CENTRAL_OFFICE]
    missing = set(profile["region"]) - set(region_names)
    if missing:
        raise ValueError(f"profile regions with no geography: {sorted(missing)}")

    # --- What and where ---------------------------------------------------------------------
    region = np.array([region_names.index(r) for r in _draw(rng, profile["region"], n)])
    category = _draw(rng, profile["category"], n)
    group = [fmt.category_group(c) for c in category]
    status = _draw(rng, profile["status"], n)
    year = np.array([int(y) for y in _draw(rng, profile["infra_year"], n)])

    by_region = geo.barangays_in_region()
    # Central Office projects can be anywhere DPWH works; regions it has no projects in (BARMM)
    # never appear in the profile, so they get none.
    anywhere = np.concatenate(
        [pool for r, pool in sorted(by_region.items()) if region_names[r] in profile["region"]]
    )
    barangay = np.empty(n, dtype=int)
    for r in range(len(region_names)):
        members = np.flatnonzero(region == r)
        pool = by_region.get(r, anywhere)
        barangay[members] = rng.choice(pool, size=len(members))
    town = np.array([geo.barangays[b].parent for b in barangay])

    mapped = rng.random(n) < profile["rates"]["coordinates"]
    lnglat = np.full((n, 2), np.nan)
    lnglat[mapped] = geo.sample_points(barangay[mapped], rng)

    # --- Offices and contractors ------------------------------------------------------------
    deos_by_region: dict[str, list[tuple[str, int]]] = defaultdict(list)
    for row in profile["deo"]:
        deos_by_region[row["region"]].append((row["deo"], row["count"]))

    deo_cache: dict[tuple[int, int], tuple[list[str], np.ndarray]] = {}

    def deo_for(i: int) -> str:
        key = (int(region[i]), int(town[i]))
        if key not in deo_cache:
            options = deos_by_region[region_names[key[0]]]
            t = geo.towns[key[1]]
            prefixes = (geo.provinces[t.parent].name.lower(), _plain_town(t.name).lower())
            local = [o for o in options if o[0].lower().startswith(prefixes)] or options
            weights = np.array([c for _, c in local], dtype=float)
            deo_cache[key] = ([d for d, _ in local], weights / weights.sum())
        choices, weights = deo_cache[key]
        return choices[rng.choice(len(choices), p=weights)]

    deo = [deo_for(i) for i in range(n)]

    firms = names.contractors(max(n // 60, 50), rng)
    deo_firms: dict[str, tuple[np.ndarray, np.ndarray]] = {}
    for office in sorted(set(deo)):
        size = min(int(rng.integers(20, 61)), len(firms))
        pool = rng.choice(len(firms), size=size, replace=False)
        ranks = np.arange(1, len(pool) + 1)
        weights = 1.0 / ranks ** rng.uniform(0.3, 1.25)  # some offices concentrated, most not
        deo_firms[office] = (pool, weights / weights.sum())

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
    durations = np.full(n, np.nan)  # actual days from start to completion, completed only
    fast = np.zeros(n, dtype=bool)
    winners: list[int | None] = []
    for i in range(n):
        cid = f"MOCK-{i + 1:06d}"
        g = group[i]
        b, t = geo.barangays[barangay[i]], geo.towns[town[i]]
        province = geo.provinces[t.parent]
        procurement = status[i] == PROCUREMENT

        work = str(rng.choice(WORKS[g]))
        if rng.random() < 0.10:
            work += f" PHASE {['II', 'III', 'IV'][int(rng.integers(0, 3))]}"
        place_roll = rng.random()
        if place_roll < 0.45:
            place = f", BRGY. {b.name.split(' (')[0].upper()}, {_plain_town(t.name)}, "
            place += province.name.upper()
            named = "barangay"
        elif place_roll < 0.75:
            place, named = f", {_plain_town(t.name)}, {province.name.upper()}", "town"
        else:
            place, named = "", None
        description = (work + place)[:255]

        if mapped[i]:
            location_method = "coordinates"
        else:
            location_method = "text" if named else "none"
        knows_town = mapped[i] or named is not None
        knows_barangay = mapped[i] or named == "barangay"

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
            pool, weights = deo_firms[deo[i]]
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
                "region": region_names[region[i]],
                "deo": deo[i],
                "latitude": None if not mapped[i] else float(lnglat[i, 1]),
                "longitude": None if not mapped[i] else float(lnglat[i, 0]),
                "psgc_barangay": b.psgc if knows_barangay else None,
                "psgc_municipality": t.psgc if knows_town else None,
                "psgc_province": province.psgc if knows_town else None,
                "location_method": location_method,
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

    # --- Signals ----------------------------------------------------------------------------
    signals: list[list[dict]] = [[] for _ in range(n)]
    scored = np.array([s != PROCUREMENT for s in status])

    for i in np.flatnonzero(scored):
        if len(records[i]["bidders"]) == 1:
            signals[i].append({"code": "few_bidders", "bidders": 1})
        share = award[i] / abc[i]
        if share >= 0.99:
            signals[i].append({"code": "near_ceiling", "award_to_abc": round(float(share), 4)})

    peer_days: dict[tuple[str, int], list[float]] = defaultdict(list)
    for i in np.flatnonzero(~np.isnan(durations)):
        peer_days[(group[i], int(region[i]))].append(durations[i])
    for i in np.flatnonzero(~np.isnan(durations)):
        median = float(np.median(peer_days[(group[i], int(region[i]))]))
        if durations[i] < 0.3 * median:
            signals[i].append(
                {
                    "code": "fast_finish",
                    "days": int(durations[i]),
                    "peer_median_days": round(median),
                    "peers": f"{group[i]}, {region_names[region[i]]}",
                }
            )

    seen: dict[tuple[str, str], list[int]] = defaultdict(list)
    for i in np.flatnonzero(scored):
        key = (deo[i], group[i])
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
            wins[deo[i]][w].append(i)
    for office, by_firm in wins.items():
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
                        "area": office,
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

    # --- Points and places ------------------------------------------------------------------
    knows_town = np.array([r["psgc_municipality"] is not None for r in records])
    points = {
        "lng": lnglat[:, 0].astype(np.float32),
        "lat": lnglat[:, 1].astype(np.float32),
        "award": np.array(
            [np.nan if r["award_amount"] is None else r["award_amount"] for r in records],
            dtype=np.float32,
        ),
        "signals": bits,
        "municipality": np.where(knows_town, town, fmt.NO_MUNICIPALITY).astype(np.uint16),
        "score": np.array([fmt.encode_score(None if np.isnan(s) else s) for s in score], np.uint8),
        "band": band,
        "category_group": np.array([fmt.CATEGORY_GROUPS.index(g) for g in group], np.uint8),
        "region": region.astype(np.uint8),
    }

    def extent(area) -> dict:
        return {"center": list(area.center), "bbox": list(area.bbox)}

    places = {
        "regions": [{"name": r.name, **extent(r)} for r in geo.regions],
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
                "name": "Philippine Barangay Boundaries (PSGC © PSA; boundaries © NAMRIA)",
                "url": "https://github.com/bendlikeabamboo/barangay-boundaries-repository",
                "license": "MIT",
                "retrieved_at": "2026-10-16",
            },
        ],
        regions=region_names,
        points=points,
        records=records,
        places=places,
        barangays=barangays,
        barangay_outlines=[fmt.outline(shape) for shape in geo.shapes],
    )
    return Result(snapshot, _stats(records, points))


def _stats(records: list[dict], points: dict[str, np.ndarray]) -> dict:
    n = len(records)

    def share(test) -> float:
        return round(sum(1 for r in records if test(r)) / n, 4)

    scored = points["band"] != fmt.NOT_SCORED
    return {
        "projects": n,
        "mapped": share(lambda r: r["latitude"] is not None),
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
