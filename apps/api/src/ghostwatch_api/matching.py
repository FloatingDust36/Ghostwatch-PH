"""Which project a report is about, by plain rules: no AI.

1. The candidates are the projects with a site near the pin (3 km, or 10 km if nothing is that
   close), each scored by how close its nearest site is and how many of the report's words its
   description shares.
2. The project the reporter named (from its card) is the match, and is always among the
   candidates, first, however far it is from the pin.
3. With no name, the best candidate is suggested only when it is clearly ahead; otherwise the
   report abstains and a reviewer picks. Either way the reviewer sees the candidates and
   decides.
"""

import math
import re
import unicodedata
from dataclasses import asdict, dataclass

import numpy as np

from ghostwatch_api.projects import Projects

NEAR_KM = 3.0
FAR_KM = 10.0
KEEP = 5
# A suggestion needs a score of at least this, and this lead over the next candidate.
SURE = 0.6
LEAD = 0.15

# Common words that say nothing about which project (English and Filipino).
STOPWORDS = {
    "the",
    "and",
    "for",
    "with",
    "this",
    "that",
    "from",
    "are",
    "was",
    "were",
    "has",
    "have",
    "had",
    "not",
    "yet",
    "but",
    "its",
    "it's",
    "our",
    "their",
    "there",
    "here",
    "been",
    "being",
    "into",
    "onto",
    "over",
    "under",
    "near",
    "than",
    "then",
    "they",
    "them",
    "what",
    "when",
    "where",
    "which",
    "who",
    "will",
    "would",
    "could",
    "should",
    "about",
    "also",
    "very",
    "just",
    "only",
    "still",
    "some",
    "any",
    "all",
    "one",
    "two",
    "ang",
    "ng",
    "sa",
    "mga",
    "na",
    "at",
    "ay",
    "ito",
    "iyan",
    "yan",
    "yung",
    "iyong",
    "dito",
    "diyan",
    "doon",
    "pa",
    "po",
    "kami",
    "namin",
    "kayo",
    "ninyo",
    "sila",
    "nila",
    "siya",
    "niya",
    "hindi",
    "wala",
    "walang",
    "may",
    "mayroon",
    "para",
    "lang",
    "din",
    "rin",
    "pero",
    "kasi",
    "kung",
    "kapag",
    "noon",
    "ngayon",
    "dahil",
    "nang",
    "nga",
    "ba",
    "eh",
    "lahat",
    "isa",
    "dalawa",
}


@dataclass(frozen=True)
class Candidate:
    contract_id: str
    description: str
    category: str
    status: str
    distance_km: float
    score: float


@dataclass(frozen=True)
class Match:
    contract_id: str | None  # the suggestion, or None: a reviewer picks
    confidence: float
    reason: str
    candidates: list[Candidate]

    def candidates_json(self) -> list[dict]:
        return [asdict(c) for c in self.candidates]


def words(text: str) -> set[str]:
    plain = unicodedata.normalize("NFD", text.lower())
    plain = "".join(ch for ch in plain if not unicodedata.combining(ch))
    return {w for w in re.findall(r"[a-z0-9]+", plain) if len(w) >= 3 and w not in STOPWORDS}


def _distances_km(data: Projects, lat: float, lng: float) -> np.ndarray:
    """Distance from the pin to every site (NaN for sites with no map point); flat-earth
    approximation, accurate to well under a percent at these distances."""
    k = 111.32
    dx = (data.site_lng.astype(np.float64) - lng) * k * math.cos(math.radians(lat))
    dy = (data.site_lat.astype(np.float64) - lat) * k
    return np.hypot(dx, dy)


def _candidate(data: Projects, project: int, distance: float, report_words: set[str]) -> Candidate:
    description = data.descriptions[project]
    shared = len(report_words & words(description))
    lexical = min(1.0, shared / max(1, min(len(report_words), 8)))
    proximity = math.exp(-distance / 1.0) if math.isfinite(distance) else 0.0
    return Candidate(
        contract_id=data.ids[project],
        description=description,
        category=data.category_groups[project],
        status=data.statuses[project],
        distance_km=round(distance, 2) if math.isfinite(distance) else -1.0,
        score=round(0.6 * proximity + 0.4 * lexical, 3),
    )


def match(data: Projects, lat: float, lng: float, text: str, named: str | None) -> Match:
    report_words = words(text)
    distances = _distances_km(data, lat, lng)

    def nearest_site_km(project: int) -> float:
        sites = np.flatnonzero(data.site_project == project)
        found = distances[sites]
        found = found[np.isfinite(found)]
        return float(found.min()) if found.size else math.inf

    named_project = data.index[named] if named and named in data.index else None

    with np.errstate(invalid="ignore"):
        for radius in (NEAR_KM, FAR_KM):
            near = np.flatnonzero(distances <= radius)
            if near.size:
                break

    # Each project once, at its nearest site.
    order = near[np.argsort(distances[near])]
    seen: dict[int, float] = {}
    for site in order:
        seen.setdefault(int(data.site_project[site]), float(distances[site]))
    if named_project is not None:
        seen.pop(named_project, None)
    scored = sorted(
        (_candidate(data, p, d, report_words) for p, d in seen.items()),
        key=lambda c: (-c.score, c.distance_km, c.contract_id),
    )

    if named_project is not None:
        chosen = _candidate(data, named_project, nearest_site_km(named_project), report_words)
        return Match(named, 1.0, "named by the reporter", [chosen, *scored[: KEEP - 1]])

    if not scored:
        return Match(None, 0.0, "no project has a site within 10 km of the pin", [])
    scored = scored[:KEEP]

    best = scored[0]
    lead = best.score - (scored[1].score if len(scored) > 1 else 0.0)
    if best.score >= SURE and lead >= LEAD:
        return Match(best.contract_id, best.score, "clearly the closest and best-worded", scored)
    return Match(None, best.score, "no candidate is clearly ahead: a reviewer picks", scored)
