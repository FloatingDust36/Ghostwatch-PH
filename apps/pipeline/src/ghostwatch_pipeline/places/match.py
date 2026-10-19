"""Give each NAMRIA barangay shape (HDX COD-AB) its current PSA code. Never guess: what can't be
matched by one of these rules is reported, not forced.

1. Same code, and the same name (or a name PSA records as a renaming or correction).
2. PSA's correspondence code: the shape's old code translated to today's, same name. Also PSA's
   recorded transfers (a barangay moved to another town, province, or region).
3. Merged barangays: shapes of the old barangays joined into the new one.
4. A divided barangay: one shape stands for all its parts, named for them.
5. Same name in a town of the same name, with exactly one such barangay.
6. Same code, similar spelling (e.g. "Cubcubboot" / "Cubcubbuot"); listed for review.
7. Towns renamed or created wholesale (BARMM's Special Geographic Area): a group of shapes is
   paired with the new town that shares most of their names, then matched by name.
8. Last, the exact same name (brackets included) as exactly one PSA barangay still without a
   shape: two same-named barangays in one town, or one that moved to a different new town.
"""

import difflib
import re
from collections import Counter, defaultdict
from dataclasses import dataclass, field

from ghostwatch_pipeline.places.psgc import Changes, Psgc

# Land under a town's care that is not a barangay ("Watershed Area under Jurisdiction of ...").
NOT_A_BARANGAY = re.compile(
    r"under jurisdiction of|unclaimed area|claimed by|north cemetery", re.IGNORECASE
)
ABBREVIATIONS = {
    r"\bsta\b\.?": "santa",
    r"\bsto\b\.?": "santo",
    r"\bsn\b\.?": "san",
    r"\bgen\b\.?": "general",
    r"\bpres\b\.?": "president",
    r"\bsr\b\.?": "senior",
}
ROMAN = (("viii", "8"), ("vii", "7"), ("iii", "3"), ("vi", "6"), ("iv", "4"), ("ix", "9"),
         ("ii", "2"), ("v", "5"), ("x", "10"), ("i", "1"))  # fmt: skip
SIMILAR = 0.8
PAIRING_OVERLAP = 0.5  # share of a shape group's names a new town must share to be its pair


def norm(name: str | None) -> str:
    """A name reduced to what identifies it: case, accents, bracketed alternate names, "Pob.",
    abbreviations, Roman numerals, "City of", and punctuation don't count."""
    text = (name or "").lower().replace("ñ", "n").replace("�", "n")
    text = re.sub(r"\([^)]*\)", "", text)
    for short, full in ABBREVIATIONS.items():
        text = re.sub(short, full, text)
    text = re.sub(r"poblacion|\bpob\b\.?", "", text)
    for roman, arabic in ROMAN:
        text = re.sub(rf"\b{roman}\b", arabic, text)
    text = text.replace("city of ", "").replace(" city", "")
    return re.sub(r"[^a-z0-9]", "", text)


def similar(a: str, b: str) -> bool:
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio() >= SIMILAR


@dataclass
class Shape:
    """One barangay shape as HDX publishes it (codes without the "PH" prefix)."""

    code: str
    name: str
    town: str
    town_code: str


@dataclass
class Match:
    # Shape index -> (PSA barangay code, why).
    codes: dict[int, tuple[str, str]] = field(default_factory=dict)
    # PSA code of a merged barangay -> the indexes of its old shapes.
    merged: dict[str, list[int]] = field(default_factory=dict)
    # Shape index -> (name for all the parts, their PSA codes): a divided barangay.
    divided: dict[int, tuple[str, list[str]]] = field(default_factory=dict)
    not_barangays: list[int] = field(default_factory=list)
    unmatched: list[int] = field(default_factory=list)
    # PSA barangays with no shape (created since the shapes were drawn, or carved from another).
    no_shape: list[str] = field(default_factory=list)

    def reasons(self) -> Counter:
        counts = Counter(reason for _, reason in self.codes.values())
        counts["merged (old shapes joined)"] = sum(len(v) for v in self.merged.values())
        counts["divided (one shape for its parts)"] = len(self.divided)
        counts["not a barangay"] = len(self.not_barangays)
        counts["unmatched"] = len(self.unmatched)
        return counts


def match(shapes: list[Shape], psgc: Psgc, changes: Changes) -> Match:
    barangays = set(psgc.barangays())
    result = Match()
    used: set[str] = set()

    def town_name(code: str) -> str:
        return psgc.names.get(psgc.town_of(code), "")

    def assign(i: int, code: str, reason: str) -> bool:
        if code in used:
            return False
        result.codes[i] = (code, reason)
        used.add(code)
        return True

    by_name_town: dict[tuple[str, str], list[str]] = defaultdict(list)
    for code in barangays:
        by_name_town[(norm(psgc.names[code]), norm(town_name(code)))].append(code)
    merged_into = {old: new for new, olds in changes.merges.items() for old in olds}
    divided = {
        (norm(name), norm(town_name(old))): (old, news)
        for old, (name, news) in changes.divisions.items()
    }

    def current_codes(shape: Shape) -> list[str]:
        """The codes this shape may have today: its own, PSA's translation of its old code, and
        where recorded transfers lead."""
        found = [shape.code, psgc.by_old_code.get(shape.code[:2] + shape.code[3:])]
        out = []
        for code in found:
            seen = 0
            while code and seen < 5:  # follow a chain of transfers
                out.append(code)
                code, seen = changes.recoded.get(code), seen + 1
        return list(dict.fromkeys(out))

    left: list[int] = []
    for i, shape in enumerate(shapes):
        if NOT_A_BARANGAY.search(shape.name):
            result.not_barangays.append(i)
            continue
        candidates = current_codes(shape)
        # 1 and 2: a code, with the same (or a recorded new) name.
        hit = next(
            (
                code
                for code in candidates
                if code in barangays
                and (
                    norm(psgc.names[code]) == norm(shape.name)
                    or norm(changes.renamed.get(code)) == norm(psgc.names[code])
                )
            ),
            None,
        )
        if hit:
            reason = "same code" if hit == shape.code else "PSA correspondence or transfer"
            if assign(i, hit, reason):
                continue
        # 3: one of several barangays merged into a new one.
        merged = next((merged_into[c] for c in candidates if c in merged_into), None)
        if merged and merged in barangays:
            result.merged.setdefault(merged, []).append(i)
            used.add(merged)
            continue
        # 4: a barangay since divided into parts.
        parts = divided.get((norm(shape.name), norm(shape.town)))
        if parts:
            _, news = parts
            names = [psgc.names[c] for c in news if c in barangays]
            result.divided[i] = (f"{shape.name} (now {names[0]} to {names[-1]})", news)
            used.update(news)
            continue
        left.append(i)

    # 5 and 6: same name in the same town; same code with a similar spelling.
    still: list[int] = []
    for i in left:
        shape = shapes[i]
        hits = [
            c for c in by_name_town.get((norm(shape.name), norm(shape.town)), []) if c not in used
        ]
        if len(hits) == 1 and assign(i, hits[0], "same name, same town"):
            continue
        close = next(
            (
                c
                for c in current_codes(shape)
                if c in barangays and similar(psgc.names[c], shape.name)
            ),
            None,
        )
        if close and assign(i, close, "same code, similar spelling (review)"):
            continue
        still.append(i)

    # 7: pair a group of shapes with the new town sharing most of their names.
    open_by_town: dict[str, dict[str, list[str]]] = defaultdict(lambda: defaultdict(list))
    for code in barangays - used:
        open_by_town[psgc.town_of(code)][norm(psgc.names[code])].append(code)
    groups: dict[str, list[int]] = defaultdict(list)
    for i in still:
        groups[shapes[i].town_code].append(i)
    last: list[int] = []
    for members in groups.values():
        names = [norm(shapes[i].name) for i in members]
        best = max(
            open_by_town,
            key=lambda town: sum(1 for n in names if open_by_town[town].get(n)),
            default=None,
        )
        overlap = sum(1 for n in names if best and open_by_town[best].get(n))
        for i in members:
            codes = (
                [c for c in open_by_town[best].get(norm(shapes[i].name), []) if c not in used]
                if best
                else []
            )
            if overlap >= PAIRING_OVERLAP * len(members) and len(codes) == 1:
                assign(i, codes[0], "town renamed or created, same name")
            else:
                last.append(i)

    # 8: the exact same name as exactly one PSA barangay still without a shape.
    exact: dict[str, list[str]] = defaultdict(list)
    for code in barangays - used:
        exact[psgc.names[code].strip().lower()].append(code)
    for i in last:
        codes = exact.get(shapes[i].name.strip().lower(), [])
        if not (len(codes) == 1 and assign(i, codes[0], "exact same name, still unmatched")):
            result.unmatched.append(i)

    result.no_shape = sorted(barangays - used)
    return result
