"""Official place names in free text (A1 step 4): which of PSA's regions, provinces, cities and
municipalities, and barangays a description names, and every place each name could be.

Deciding which one a record means, from all its names together, is step 6 (ADR 0019). This module
only reads names, carefully, because many are ordinary words or repeat across the country:

- A **barangay** name counts only when the text marks it ("Brgy." / "Bgy." / "Barangay") or names
  its own city or municipality right after it ("GUINTAS - BAROTAC NUEVO"); 607 barangays are named
  "Poblacion", 244 "San Jose", 123 "Rizal".
- Any name followed by a street word ("RIZAL AVE.", "CAPIZ RD") is a street, not a place.
- Only official names count: a neighbourhood like "Bacood" names nothing.

Names are compared as words: case, accents, punctuation, and PSA's encoding of "ñ" don't matter;
"Sto." is "Santo", "Brgy." is "Barangay", Roman numerals are numbers ("Pasong Buaya 2" =
"Pasong Buaya II"), and "City of Imus" = "Imus City" = "Imus".
"""

import re
import unicodedata
from dataclasses import dataclass, field

from ghostwatch_pipeline.places.match import ABBREVIATIONS, ROMAN
from ghostwatch_pipeline.places.psgc import Psgc
from ghostwatch_pipeline.places.regions import dpwh_region

LEVELS = {
    "Reg": "region",
    "Prov": "province",
    "City": "municipality",
    "Mun": "municipality",
    "SubMun": "municipality",  # Manila's districts (Tondo, Sampaloc…) stand for the City of Manila
    "Bgy": "barangay",
}
MARKERS = {"barangay", "barangays", "brgy", "brgys", "bgy", "bgys", "brg"}
STREET_WORDS = {"st", "street", "ave", "avenue", "blvd", "boulevard", "rd", "road", "drive", "ext"}
# Words that end a road's name ("Surigao-Davao Coastal Rd", "Davao-Cotabato Rd (… Sect)").
ROAD_WORDS = STREET_WORDS | {"highway", "hwy", "sect", "section", "bypass", "diversion"}
JOIN = "~"  # a hyphen between two words ("Surigao-Davao"), kept as a word of its own
LONGEST_NAME = 7  # words; no official name is longer
_ROMAN = dict(ROMAN)
# Region names people write besides PSA's ("Region III (Central Luzon)").
REGION_ALIASES = {"National Capital Region (NCR)": ["Metro Manila", "NCR"]}


@dataclass(frozen=True)
class Place:
    code: str
    level: str  # region, province, municipality, barangay
    name: str
    municipality: str | None  # the city or municipality it is in (or is), for barangays and towns
    province: str | None  # None for a city outside any province, and for regions
    region: str


@dataclass(frozen=True)
class Mention:
    """A name found in a text: its words, and every place it could be."""

    words: str
    start: int  # word positions in the text
    end: int
    places: tuple[str, ...]  # PSA codes
    marked: bool = False  # written as a barangay ("Brgy. Maloco")


def words(text: str | None) -> list[str]:
    """A text as comparable words: lowercase, no accents, abbreviations spelled out, Roman numerals
    as numbers, "Brgy."/"Bgy." as "barangay"."""
    text = (text or "").lower().replace("�", "n").replace("ñ", "n")
    text = "".join(c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c))
    text = re.sub(r"\bsta\b\.?\s*(?=\d)", "station ", text)  # "STA. 0+500" is a station
    for short, full in ABBREVIATIONS.items():
        text = re.sub(short, full, text)
    text = re.sub(r"(?<=[a-z0-9])-(?=[a-z0-9])", f" {JOIN} ", text)
    tokens = re.findall(rf"[a-z0-9]+|{JOIN}", text)
    return ["barangay" if t in MARKERS else _ROMAN.get(t, t) for t in tokens]


def _forms(name: str, level: str) -> set[tuple[str, ...]]:
    """The ways a place's name is written: PSA's own, without a bracketed alternate or with it
    alone, and for cities with and without "City"."""
    names = {name}
    bracket = re.match(r"^(.*?)\s*\(([^)]*)\)\s*$", name)
    if bracket:
        names |= {bracket.group(1), bracket.group(2)}
    if "/" in name:  # "Tondo I/II"
        names.add(name.split("/")[0])
    forms = {tuple(words(n)) for n in names}
    if level in ("City", "SubMun"):
        for form in list(forms):
            core = tuple(w for w in form if w not in ("city", "of"))
            if form[:2] == ("city", "of") or form[-1:] == ("city",):
                forms |= {core, (*core, "city"), ("city", "of", *core)}
            if level == "SubMun":
                forms.add(tuple(w for w in core if not w.isdigit()))
    if level == "Reg":
        dpwh = dpwh_region(name)
        forms.add(tuple(words(dpwh)))
        for alias in REGION_ALIASES.get(name, []):
            forms.add(tuple(words(alias)))
    return {f for f in forms if f}


@dataclass
class PlaceNames:
    """PSA's official names, ready to find in text."""

    places: dict[str, Place]
    index: dict[tuple[str, ...], set[str]] = field(default_factory=dict)

    @classmethod
    def from_psgc(cls, psgc: Psgc) -> "PlaceNames":
        places: dict[str, Place] = {}
        index: dict[tuple[str, ...], set[str]] = {}
        manila = {}
        for code, level in psgc.levels.items():
            if level not in LEVELS:
                continue
            kind = LEVELS[level]
            # A district stands for its city: names map to the city's code.
            target = code[:5] + "00000" if level == "SubMun" else code
            if level == "SubMun":
                manila[code] = target
            else:
                town = (
                    psgc.town_of(code)
                    if kind == "barangay"
                    else code
                    if kind == "municipality"
                    else None
                )
                places[code] = Place(
                    code=code,
                    level=kind,
                    name=psgc.names[code].replace("�", "ñ"),
                    municipality=town,
                    province=None if kind == "region" else psgc.province_of(code),
                    region=psgc.region_of(code),
                )
            for form in _forms(psgc.names[code], level):
                index.setdefault(form, set()).add(target)
        return cls(places=places, index=index)

    def find(self, text: str | None) -> list[Mention]:
        """Every official name in a text, read as described above, in order."""
        tokens = words(text)
        found: list[Mention] = []
        k, marked = 0, False
        while k < len(tokens):
            match = None
            for size in range(min(LONGEST_NAME, len(tokens) - k), 0, -1):
                codes = self.index.get(tuple(tokens[k : k + size]))
                if codes:
                    match = (size, codes)
                    break
            if match is None:
                marked = tokens[k] == "barangay"
                k += 1
                continue
            size, codes = match
            numbered = tokens[k] == "barangay"  # Manila's "Barangay 587": the marker is the name
            found.append(
                Mention(
                    words=" ".join(tokens[k : k + size]),
                    start=k,
                    end=k + size,
                    places=tuple(sorted(codes)),
                    marked=marked or numbered,
                )
            )
            marked = False
            k += size
        return self._read(found, tokens)

    def _in_road_name(self, mention: Mention, tokens: list[str]) -> bool:
        """Part of a hyphenated road name ("SURIGAO-DAVAO COASTAL RD"): the road's ends, not
        where the work is."""
        start, end = mention.start, mention.end
        joined = (start > 0 and tokens[start - 1] == JOIN) or (
            end < len(tokens) and tokens[end] == JOIN
        )
        if not joined:
            return False
        k = end
        while k < len(tokens) and k < end + 12:  # along the hyphenated chain to the road word
            if tokens[k] in ROAD_WORDS:
                return True
            if tokens[k] in MARKERS or tokens[k] == "barangay":
                return False  # "Tudingan-San Antonio Barangay Road": named for its barangays
            k += 1
        return False

    def _read(self, found: list[Mention], tokens: list[str]) -> list[Mention]:
        kept = []
        for i, mention in enumerate(found):
            after = tokens[mention.end] if mention.end < len(tokens) else None
            if after in STREET_WORDS and not mention.marked:
                continue  # a street named for a place
            if not mention.marked and self._in_road_name(mention, tokens):
                continue
            following = found[i + 1] if i + 1 < len(found) else None
            towns_next = (
                {
                    self.places[c].code
                    for c in following.places
                    if self.places.get(c) and self.places[c].level == "municipality"
                }
                if following and following.start == mention.end
                else set()
            )
            others = [c for c in mention.places if self.places[c].level != "barangay"]
            barangays = [c for c in mention.places if self.places[c].level == "barangay"]
            # "GUINTAS - BAROTAC NUEVO": only the barangays of the town that follows. A marked
            # barangay keeps every candidate if none is in that town (step 6 flags it).
            in_town = [c for c in barangays if self.places[c].municipality in towns_next]
            places = others + (in_town or (barangays if mention.marked else []))
            if places:
                kept.append(
                    Mention(
                        mention.words, mention.start, mention.end, tuple(places), mention.marked
                    )
                )
        return kept
