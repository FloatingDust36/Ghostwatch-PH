"""Placing sites without a map point from everything the record says (A1 step 6, ADR 0019).

Every official name in a site's region and province labels, its components' descriptions, and the
project's description is evidence (placenames.py reads them). Each place any name could be scores
how many names fit it: a name fits a place when it names the place itself or one it is in (its
city or municipality, province, or region). The site's own names (its labels and components)
count first; the project's description, shared by all its sites and often naming every one of
them, only decides between places the site's own names score equally. The site goes to the
best-scoring place, the most specific one when one is inside another:

    "… CAPIZ RD … GUINTAS - BAROTAC NUEVO", labelled Iloilo
    → Guintas in Barotac Nuevo fits "Guintas", "Barotac Nuevo", and "Iloilo": it scores 3.

When different places still score the same ("… ROAD, SAN JOSE": ten cities and municipalities),
the handling office breaks the tie: the one in the office's province (or city), else its region
(`text_and_office`). The office only chooses among places the text names. If the tie remains, the
site goes to what the tied places share (their province or region), or stays unplaced.
"""

from dataclasses import dataclass

import duckdb

from ghostwatch_pipeline.ledger.placenames import Mention, PlaceNames
from ghostwatch_pipeline.ledger.sites import load

DEPTH = {"region": 0, "province": 1, "municipality": 2, "barangay": 3}


@dataclass(frozen=True)
class Placement:
    code: str
    level: str
    by: str  # "text" or "text_and_office"


@dataclass(frozen=True)
class Record:
    """What a record says about where one site is."""

    texts: tuple[str, ...]  # the site's own descriptions (its components', or a bare project's)
    context: tuple[str, ...] = ()  # shared with the project's other sites: its description
    region_labels: tuple[str, ...] = ()
    province_labels: tuple[str, ...] = ()
    office_region: str | None = None
    office: str | None = None


class TextPlacer:
    def __init__(self, names: PlaceNames):
        self.names = names

    def ancestors(self, code: str) -> set[str]:
        """A place and every place it is in."""
        place = self.names.places[code]
        return {c for c in (code, place.municipality, place.province, place.region) if c}

    def _labelled(self, label: str | None, levels: tuple[str, ...]) -> Mention | None:
        """A region or province label as evidence: only places of those levels (a province label
        "COTABATO" is the province, not Cotabato City)."""
        for mention in self.names.find(label):
            places = tuple(c for c in mention.places if self.names.places[c].level in levels)
            if places:
                return Mention(mention.words, mention.start, mention.end, places, True)
        return None

    def evidence(self, record: Record) -> tuple[list[Mention], list[Mention]]:
        """The site's own evidence, and the shared context's."""
        own = [m for text in record.texts for m in self.names.find(text)]
        for label in record.region_labels:
            own.append(self._labelled(label, ("region",)))
        for label in record.province_labels:
            own.append(self._labelled(label, ("province", "region")))
        context = [m for text in record.context for m in self.names.find(text)]
        return [m for m in own if m], context

    def office_places(self, record: Record) -> tuple[set[str], set[str]]:
        """The handling office's province or city, and its region, as far as its names say."""
        local = {
            c
            for m in self.names.find(record.office)
            for c in m.places
            if self.names.places[c].level in ("province", "municipality")
        }
        region = {
            c
            for m in self.names.find(record.office_region)
            for c in m.places
            if self.names.places[c].level == "region"
        }
        return local, region

    def place(self, record: Record) -> Placement | None:
        own, context = self.evidence(record)
        candidates = {c for m in own + context for c in m.places}
        if not candidates:
            return None
        ancestry = {c: self.ancestors(c) for c in candidates}

        def fits(c: str, mentions: list[Mention]) -> int:
            return sum(1 for m in mentions if ancestry[c] & set(m.places))

        score = {c: (fits(c, own), fits(c, context)) for c in candidates}
        top = max(score.values())
        best = {c for c in candidates if score[c] == top}
        # One inside another: keep the more specific.
        best = {c for c in best if not any(c != d and c in ancestry[d] for d in best)}
        if len(best) == 1:
            return self._placement(best.pop(), "text")
        local, region = self.office_places(record)
        for office in (local, region):
            chosen = {c for c in best if ancestry[c] & office}
            if len(chosen) == 1:
                return self._placement(chosen.pop(), "text_and_office")
            if chosen:
                return self._shared(chosen, "text_and_office")
        return self._shared(best, "text")

    def _shared(self, places: set[str], by: str) -> Placement | None:
        """The most specific place all of them are in, if any."""
        common = set.intersection(*(self.ancestors(c) for c in places))
        if not common:
            return None
        deepest = max(common, key=lambda c: DEPTH[self.names.places[c].level])
        return self._placement(deepest, by)

    def _placement(self, code: str, by: str) -> Placement:
        return Placement(code=code, level=self.names.places[code].level, by=by)

    def codes(self, placement: Placement) -> tuple[str | None, str | None, str | None, str]:
        """The PSA codes of a placement: barangay, city or municipality, province, region (each
        empty below the level it was placed to)."""
        place = self.names.places[placement.code]
        return (
            placement.code if place.level == "barangay" else None,
            place.municipality if place.level in ("barangay", "municipality") else None,
            place.province if place.level != "region" else None,
            place.region,
        )


def place_unpinned(con: duckdb.DuckDBPyConnection, placer: TextPlacer) -> dict:
    """Place every site without a map point from its record, and give each project with no
    components one site if its description places it. Returns the build report's counts."""
    sites = con.execute(
        """
        select s.contract_id, s.site,
               list(c.description order by c.position),
               list(distinct c.region) filter (where c.region is not null),
               list(distinct c.province) filter (where c.province is not null),
               any_value(p.description), any_value(p.office_region), any_value(p.office)
        from sites s
        join components c on c.contract_id = s.contract_id and c.site = s.site
        join projects p on p.contract_id = s.contract_id
        where s.latitude is null
        group by s.contract_id, s.site
        """
    ).fetchall()
    bare = con.execute(
        "select contract_id, description, office_region, office from projects "
        "where contract_id not in (select contract_id from components)"
    ).fetchall()

    def placed(record: Record) -> tuple:
        placement = placer.place(record)
        if placement is None:
            return (None, None, None, None, None, None)
        return (*placer.codes(placement), placement.level, placement.by)

    updates = []
    for cid, site, texts, regions, provinces, description, office_region, office in sites:
        record = Record(
            texts=tuple(t for t in texts if t),
            context=(description or "",),
            region_labels=tuple(regions or ()),
            province_labels=tuple(provinces or ()),
            office_region=office_region,
            office=office,
        )
        updates.append((cid, site, *placed(record)))
    new = []
    for cid, description, office_region, office in bare:
        codes = placed(Record((description or "",), office_region=office_region, office=office))
        if codes[-1] is not None:
            new.append((cid, 1, *codes))

    names = [
        "contract_id", "site", "psgc_barangay", "psgc_municipality", "psgc_province",
        "psgc_region", "placed_level", "placed_by",
    ]  # fmt: skip
    types = ["varchar", "integer", *["varchar"] * 6]
    load(con, "text_placed", names, types, updates)
    con.execute(
        """
        update sites set psgc_barangay = t.psgc_barangay, psgc_municipality = t.psgc_municipality,
            psgc_province = t.psgc_province, psgc_region = t.psgc_region,
            placed_level = t.placed_level, placed_by = t.placed_by
        from text_placed t
        where sites.contract_id = t.contract_id and sites.site = t.site
        """
    )
    load(con, "described", names, types, new)
    con.execute(
        """
        insert into sites by name
        select d.*, provenance.* from described d, provenance
        """
    )
    con.execute("create or replace table sites as select * from sites order by contract_id, site")

    def count(sql: str) -> int:
        return con.execute(sql).fetchone()[0]

    by_level = {
        level: count(
            "select count(*) from sites where latitude is null and placed_level = '" + level + "'"
        )
        for level in DEPTH
    }
    return {
        "sites_without_point": len(sites),
        "placed_by_level": by_level,
        "placed_with_office": count(
            "select count(*) from sites where placed_by = 'text_and_office'"
        ),
        "not_placed": count(
            "select count(*) from sites where latitude is null and placed_by is null"
        ),
        "projects_without_components": len(bare),
        "placed_from_description": len(new),
    }
