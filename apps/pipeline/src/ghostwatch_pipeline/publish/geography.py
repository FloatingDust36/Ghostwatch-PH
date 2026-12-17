"""The map's places, from the official places: NAMRIA's barangay shapes with PSA's
codes and names, as built by ghostwatch_pipeline.places.

Cities and municipalities, provinces, and regions are built from the barangays themselves, so every
level nests exactly. Region names are converted to the ones DPWH uses. `map_places` turns them into
the map's place files.
"""

import json
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import numpy as np
import pyogrio
import shapely
from ghostwatch_core import mapformat as fmt
from ghostwatch_core.places.regions import REGION_LABELS, REGION_ORDER, dpwh_region

# The levels whose borders the map draws, largest first (apps/web/src/map/levels.ts).
LEVELS = ("region", "province", "municipality", "barangay")


@dataclass
class Area:
    name: str
    psgc: str
    parent: int  # index of the containing area one level up (-1 for regions)
    center: tuple[float, float] = (0.0, 0.0)
    bbox: tuple[float, float, float, float] = (0.0, 0.0, 0.0, 0.0)


@dataclass
class Geography:
    regions: list[Area]
    provinces: list[Area]
    towns: list[Area]
    barangays: list[Area]
    shapes: list = field(repr=False)  # barangay polygons, same order as barangays
    # The land of the whole country, to tell land from sea (a spot between barangay borders).
    country: object | None = field(default=None, repr=False)
    # Each municipality's outline at full detail, same order as `towns` (None where there is none).
    town_shapes: list | None = field(default=None, repr=False)
    # Each barangay's shape at full detail, same order as barangays (None where there is none).
    barangay_detail: list | None = field(default=None, repr=False)

    def unit_of(self, level: str) -> np.ndarray:
        """For each barangay, the index of the region, province, municipality, or barangay it
        is in."""
        town = np.array([b.parent for b in self.barangays], dtype=np.int64)
        if level == "barangay":
            return np.arange(len(self.barangays))
        if level == "municipality":
            return town
        province = np.array([t.parent for t in self.towns], dtype=np.int64)[town]
        if level == "province":
            return province
        return np.array([p.parent for p in self.provinces], dtype=np.int64)[province]

    def borders(self) -> dict[str, list[list[list[float]]]]:
        """Every unit's outline at each level (LEVELS), as lists of [lng, lat] points.

        Taken from the barangays' shared borders, which were simplified together, so a border two
        barangays share is the same segments in both. A segment found in exactly two barangays is
        a border between them; it is a municipality border too if the two are in different
        municipalities, and so on up. A segment in one barangay only is its edge with the sea (or with land no barangay
        covers): it belongs to every level, so each unit is a closed shape even where its edge is
        all coastline, as islands are. Every level's lines lie exactly on the finer ones'.
        """
        shapes = np.array(self.shapes, dtype=object)
        parts, owner = shapely.get_parts(shapes, return_index=True)
        polygon = shapely.get_type_id(parts) == 3
        rings, ring_part = shapely.get_rings(parts[polygon], return_index=True)
        ring_owner = owner[polygon][ring_part]
        coords, ring = shapely.get_coordinates(rings, return_index=True)
        same_ring = ring[1:] == ring[:-1]
        a, b = coords[:-1][same_ring], coords[1:][same_ring]
        seg_owner = ring_owner[ring[:-1][same_ring]]
        # The same segment, whichever way each ring runs along it.
        flip = (a[:, 0] > b[:, 0]) | ((a[:, 0] == b[:, 0]) & (a[:, 1] > b[:, 1]))
        low, high = np.where(flip[:, None], b, a), np.where(flip[:, None], a, b)
        keys = np.round(np.hstack([low, high]), 7)
        _, first, inverse, counts = np.unique(
            keys, axis=0, return_index=True, return_inverse=True, return_counts=True
        )
        inverse = inverse.ravel()
        order = np.argsort(inverse, kind="stable")
        starts = np.concatenate([[0], np.cumsum(counts)[:-1]])
        pair = counts == 2
        side_a = seg_owner[order[starts[pair]]]
        side_b = seg_owner[order[starts[pair] + 1]]
        shared = keys[first[pair]].reshape(-1, 2, 2)
        edge = keys[first[counts == 1]].reshape(-1, 2, 2)  # the coast, in every level
        segments = np.concatenate([shared, edge])

        lines: dict[str, list] = {}
        for level in LEVELS:
            unit = self.unit_of(level)
            between = np.concatenate([unit[side_a] != unit[side_b], np.ones(len(edge), bool)])
            if not between.any():
                lines[level] = []
                continue
            merged = shapely.line_merge(
                shapely.multilinestrings(shapely.linestrings(segments[between]))
            )
            lines[level] = [
                [[round(x, 5), round(y, 5)] for x, y in line.coords]
                for line in shapely.get_parts(merged)
                if not line.is_empty
            ]
        return lines

    def area_shapes(self, level: str) -> list:
        """Each region's or province's shape: its barangays (as simplified together) joined."""
        unit = self.unit_of(level)
        count = len(self.regions if level == "region" else self.provinces)
        shapes = np.array(self.shapes, dtype=object)
        joined = []
        for k in range(count):
            members = shapes[unit == k]
            try:
                joined.append(shapely.coverage_union_all(members) if len(members) else None)
            except shapely.errors.GEOSException:  # a coverage with overlaps: join the slow way
                joined.append(shapely.union_all(members))
        return joined


def _merge_extent(areas: list[Area], children: list[Area]) -> None:
    """Set each area's bbox to the union of its children's, and its center to their mean."""
    groups: dict[int, list[Area]] = {}
    for child in children:
        groups.setdefault(child.parent, []).append(child)
    for index, area in enumerate(areas):
        kids = groups.get(index, [])
        if not kids:
            continue
        boxes = np.array([k.bbox for k in kids])
        west, south = boxes[:, :2].min(axis=0)
        east, north = boxes[:, 2:].max(axis=0)
        area.bbox = (
            round(float(west), 5),
            round(float(south), 5),
            round(float(east), 5),
            round(float(north), 5),
        )
        x, y = np.array([k.center for k in kids]).mean(axis=0)
        area.center = (round(float(x), 5), round(float(y), 5))


def load(folder: Path) -> Geography:
    features = json.loads((folder / "barangays.geojson").read_text(encoding="utf-8"))["features"]
    regions: list[Area] = []
    provinces: list[Area] = []
    towns: list[Area] = []
    barangays: list[Area] = []
    shapes = []
    index: dict[tuple[str, str], int] = {}

    def add(target: list[Area], level: str, key: str, area: Area) -> int:
        """Index of the area with this key, adding it on first sight."""
        if (level, key) not in index:
            target.append(area)
            index[(level, key)] = len(target) - 1
        return index[(level, key)]

    def by_place(f: dict) -> tuple:
        p = f["properties"]
        return (p["town_psgc"], p["psgc"] or "~", p["name"])

    for feature in sorted(features, key=by_place):
        p = feature["properties"]
        if feature["geometry"] is None:
            continue
        shape = shapely.geometry.shape(feature["geometry"])
        if shape.is_empty:
            continue
        region_name = dpwh_region(p["region"])
        region = add(regions, "region", p["region_psgc"], Area(region_name, p["region_psgc"], -1))
        province = add(
            provinces,
            "province",
            p["province_key"],
            Area(p["province"], p["province_psgc"], region),
        )
        town = add(towns, "town", p["town_psgc"], Area(p["town"], p["town_psgc"], province))
        shapely.prepare(shape)
        point = shape.representative_point()
        barangays.append(
            Area(
                p["name"],
                p["psgc"],
                town,
                (round(point.x, 5), round(point.y, 5)),
                tuple(round(v, 6) for v in shape.bounds),
            )
        )
        shapes.append(shape)

    # Regions north to south, the order people expect in lists.
    unknown = {r.name for r in regions} - set(REGION_ORDER)
    if unknown:
        raise ValueError(f"regions with no label: {sorted(unknown)}")
    order = sorted(range(len(regions)), key=lambda r: REGION_ORDER.index(regions[r].name))
    new_index = {old: new for new, old in enumerate(order)}
    regions = [regions[r] for r in order]
    for area in provinces:
        area.parent = new_index[area.parent]

    _merge_extent(towns, barangays)
    _merge_extent(provinces, towns)
    _merge_extent(regions, provinces)
    return Geography(
        regions,
        provinces,
        towns,
        barangays,
        shapes,
        country=_country(folder),
        town_shapes=_town_shapes(folder, towns),
        barangay_detail=_barangay_detail(folder, towns, barangays),
    )


def _barangay_detail(folder: Path, towns: list[Area], barangays: list[Area]) -> list | None:
    """Full-detail barangay shapes (built with the places), in barangays order."""
    path = folder / "barangays-detail.fgb"
    if not path.exists():
        return None
    meta, _, wkb, fields = pyogrio.raw.read(path, columns=["name", "psgc", "town_psgc"])
    columns = dict(zip(meta["fields"], fields, strict=True))
    keys = zip(columns["town_psgc"], columns["psgc"], columns["name"], strict=True)
    by_key = dict(zip(keys, shapely.from_wkb(wkb), strict=True))
    return [by_key.get((towns[b.parent].psgc, b.psgc, b.name)) for b in barangays]


def _town_shapes(folder: Path, towns: list[Area]) -> list | None:
    """Full-detail municipality outlines (built with the places), in `towns` order."""
    path = folder / "towns.geojson"
    if not path.exists():
        return None
    by_psgc = {
        f["properties"]["town_psgc"]: shapely.geometry.shape(f["geometry"])
        for f in json.loads(path.read_text(encoding="utf-8"))["features"]
    }
    return [by_psgc.get(town.psgc) for town in towns]


def _country(folder: Path) -> Any:
    """The country's land (built with the places), to tell land from sea."""
    path = folder / "country.geojson"
    if not path.exists():
        return None  # optional: without it, the app can't tell a gap from the sea
    return shapely.geometry.shape(json.loads(path.read_text(encoding="utf-8"))["geometry"])


def _retrieved(source_folder: str) -> str:
    """The retrieval date of a raw download, from its date-stamped folder (raw/<source>/<date>)."""
    return Path(source_folder.replace("\\", "/")).name


def sources(folder: Path) -> list[dict]:
    """Where the places come from, with the dates their raw files were downloaded."""
    provenance = json.loads((folder / "PROVENANCE.json").read_text(encoding="utf-8"))
    return [
        {
            "name": "Philippines Subnational Administrative Boundaries "
            "(NAMRIA and PSA, published by OCHA)",
            "url": "https://data.humdata.org/dataset/cod-ab-phl",
            "license": "CC BY-IGO 3.0",
            "retrieved_at": _retrieved(provenance["shapes_source"]),
        },
        {
            "name": "Philippine Standard Geographic Code (PSA)",
            "url": "https://psa.gov.ph/classification/psgc",
            "license": "Acknowledgement of the PSA as the source",
            "retrieved_at": _retrieved(provenance["codes_source"]),
        },
    ]


def map_places(geo: Geography) -> dict:
    """The place parts of a public snapshot (the fmt.Snapshot fields of the same names)."""

    def extent(area: Area) -> dict:
        return {"center": list(area.center), "bbox": list(area.bbox)}

    places: dict[str, Any] = {
        "regions": [
            {"name": r.name, "label": REGION_LABELS[r.name], "psgc": r.psgc, **extent(r)}
            for r in geo.regions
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
    return {
        "regions": [r.name for r in geo.regions],
        "places": places,
        "barangays": [
            {"name": b.name, "municipality": b.parent, "psgc": b.psgc, "center": list(b.center)}
            for b in geo.barangays
        ],
        "barangay_outlines": [fmt.outline(shape) for shape in geo.shapes],
        "municipality_outlines": _municipality_outlines(geo),
        "region_outlines": [
            None if s is None else fmt.outline(s) for s in geo.area_shapes("region")
        ],
        "province_outlines": [
            None if s is None else fmt.outline(s) for s in geo.area_shapes("province")
        ],
        "borders": geo.borders(),
    }


def _municipality_outlines(geo: Geography) -> list[dict | None] | None:
    """Each city's or municipality's full-detail outline, with its barangays at full detail when
    they're known."""
    if geo.town_shapes is None:
        return None
    members: dict[int, list[int]] = {}
    for b, barangay in enumerate(geo.barangays):
        members.setdefault(barangay.parent, []).append(b)
    detail = geo.barangay_detail
    outlines: list[dict | None] = []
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
