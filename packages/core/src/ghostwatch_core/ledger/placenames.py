"""PSA's official place names, and which places a component's region or province label names.

`components[].province` and `components[].region` are matched to PSA's official list as whole
labels; free text such as `components[].description` is never read for places.

Names are compared as words: case, accents, punctuation, and PSA's encoding of "ñ" don't matter;
"Sto." is "Santo", Roman numerals are numbers, and "City of Imus" = "Imus City" = "Imus". A label
with a bracketed alternate ("COTABATO (NORTH COTABATO)") is matched by either part.
"""

import re
import unicodedata
from dataclasses import dataclass, field

from ghostwatch_core.places.psgc import Psgc
from ghostwatch_core.places.regions import dpwh_region
from ghostwatch_core.places.words import ABBREVIATIONS, ROMAN

LEVELS = {
    "Reg": "region",
    "Prov": "province",
    "City": "municipality",
    "Mun": "municipality",
    "SubMun": "municipality",  # Manila's districts (Tondo, Sampaloc…) stand for the City of Manila
    "Bgy": "barangay",
}
_ROMAN = dict(ROMAN)
# Region names written besides PSA's ("Region III (Central Luzon)").
REGION_ALIASES = {
    "National Capital Region (NCR)": ["Metro Manila", "Metropolitan Manila", "NCR"],
}
# Provinces renamed or divided since, by the names DPWH records still use: each stands for the
# province or provinces it became.
FORMER_PROVINCES = {
    "Maguindanao": ("Maguindanao del Norte", "Maguindanao del Sur"),  # divided in 2022
    "Compostela Valley": ("Davao de Oro",),  # renamed in 2019
}


@dataclass(frozen=True)
class Place:
    code: str
    level: str  # region, province, municipality, barangay
    name: str
    municipality: str | None  # the city or municipality it is in (or is), for barangays and those
    province: str | None  # None for a city outside any province, and for regions
    region: str


def _first_word(pattern: str) -> str:
    """The word an abbreviation's pattern begins with (after its leading \\b)."""
    found = re.match(r"\\b(\w+)", pattern)
    if found is None:
        raise ValueError(f"No leading word in {pattern!r}")
    return found.group(1)


_ABBREVIATIONS = [
    (_first_word(short), re.compile(short), full) for short, full in ABBREVIATIONS.items()
]
_TOKEN = re.compile(r"[a-z0-9]+")
_BRACKET = re.compile(r"^(.*?)\s*\(([^)]*)\)\s*$")


def words(text: str | None) -> list[str]:
    """A name as comparable words: lowercase, no accents, abbreviations spelled out, Roman numerals
    as numbers."""
    text = (text or "").lower().replace("\ufffd", "n").replace("ñ", "n")
    if not text.isascii():
        text = "".join(
            c for c in unicodedata.normalize("NFD", text) if not unicodedata.combining(c)
        )
    for word, pattern, full in _ABBREVIATIONS:
        if word in text:
            text = pattern.sub(full, text)
    return [_ROMAN.get(t, t) for t in _TOKEN.findall(text)]


def _forms(name: str, level: str) -> set[tuple[str, ...]]:
    """The ways a place's name is written: PSA's own, without a bracketed alternate or with it
    alone, and for cities with and without "City"."""
    names = {name}
    bracket = _BRACKET.match(name)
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
        forms.add(tuple(words(dpwh_region(name))))
        for alias in REGION_ALIASES.get(name, []):
            forms.add(tuple(words(alias)))
    return {f for f in forms if f}


@dataclass
class PlaceNames:
    """PSA's official names, ready to match labels against."""

    places: dict[str, Place]
    index: dict[tuple[str, ...], set[str]] = field(default_factory=dict)
    _labels: dict[tuple[str, tuple[str, ...]], tuple[str, ...]] = field(
        default_factory=dict, repr=False
    )

    @classmethod
    def from_psgc(cls, psgc: Psgc) -> "PlaceNames":
        places: dict[str, Place] = {}
        index: dict[tuple[str, ...], set[str]] = {}
        for code, level in psgc.levels.items():
            if level not in LEVELS:
                continue
            kind = LEVELS[level]
            # A district stands for its city: its names map to the city's code.
            target = code[:5] + "00000" if level == "SubMun" else code
            if level != "SubMun":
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
                    name=psgc.names[code].replace("\ufffd", "ñ"),
                    municipality=town,
                    province=None if kind == "region" else psgc.province_of(code),
                    region=psgc.region_of(code),
                )
            for form in _forms(psgc.names[code], level):
                index.setdefault(form, set()).add(target)
        provinces = {p.name: code for code, p in places.items() if p.level == "province"}
        for former, now in FORMER_PROVINCES.items():
            codes = {provinces[name] for name in now if name in provinces}
            if codes:
                index.setdefault(tuple(words(former)), set()).update(codes)
        return cls(places=places, index=index)

    def label(self, text: str | None, levels: tuple[str, ...]) -> tuple[str, ...]:
        """The places a whole label names, at the first of `levels` it names any at ("COTABATO"
        as a province label is the province, not Cotabato City); empty if it names none."""
        if not text or not text.strip():
            return ()
        key = (text, levels)
        if key not in self._labels:
            parts = [text]
            bracket = _BRACKET.match(text.strip())
            if bracket:
                parts += [bracket.group(1), bracket.group(2)]
            found: tuple[str, ...] = ()
            for level in levels:
                for part in parts:
                    codes = self.index.get(tuple(words(part)), set())
                    found = tuple(sorted(c for c in codes if self.places[c].level == level))
                    if found:
                        break
                if found:
                    break
            self._labels[key] = found
        return self._labels[key]

    def ancestors(self, code: str) -> set[str]:
        """A place and every place it is in."""
        place = self.places[code]
        return {c for c in (code, place.municipality, place.province, place.region) if c}

    def shared(self, codes: tuple[str, ...]) -> str | None:
        """The most specific place all of `codes` are (or are in): "MAGUINDANAO", now two
        provinces, is their region."""
        if not codes:
            return None
        common = set.intersection(*(self.ancestors(c) for c in codes))
        depth = {"region": 0, "province": 1, "municipality": 2, "barangay": 3}
        return max(common, key=lambda c: depth[self.places[c].level]) if common else None

    def codes(self, code: str) -> tuple[str | None, str | None, str | None, str]:
        """A place's PSA codes: barangay, city or municipality, province, region (each empty below
        the place's own level)."""
        place = self.places[code]
        return (
            code if place.level == "barangay" else None,
            place.municipality if place.level in ("barangay", "municipality") else None,
            place.province if place.level != "region" else None,
            place.region,
        )
