"""Philippine administrative geography from the PSGC barangay boundaries (BetterGov dataset 23).

Towns, provinces, and regions are built from the barangays themselves, so every level shares the
same codes and nests exactly. Region names are converted to the ones DPWH uses.
"""

import json
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import shapely

COUNTRY_SIMPLIFY = 0.002  # degrees (~200 m): plenty for telling land from sea under the pin

# Created in 2024, after the 2023 boundaries; DPWH already reports these provinces under it.
NEGROS_ISLAND_REGION = {"Negros Occidental", "Negros Oriental", "Siquijor"}
DPWH_REGION_NAMES = {
    "National Capital Region (NCR)": "National Capital Region",
    "Cordillera Administrative Region (CAR)": "Cordillera Administrative Region",
    "Mimaropa Region": "Region IV-B",
    # DPWH has no projects here (BARMM builds its own), but places in it still need names.
    "Bangsamoro Autonomous Region In Muslim Mindanao (BARMM)": "BARMM",
}


def dpwh_region(boundary_region: str, province: str) -> str:
    """The name DPWH uses for a boundary region."""
    if province in NEGROS_ISLAND_REGION:
        return "Negros Island Region"
    if boundary_region in DPWH_REGION_NAMES:
        return DPWH_REGION_NAMES[boundary_region]
    return boundary_region.split(" (")[0]  # "Region I (Ilocos Region)" -> "Region I"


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
    # The land of the whole country. The published barangay borders are simplified so much that
    # small city barangays leave gaps between them; this tells a gap (land) from the sea.
    country: object | None = field(default=None, repr=False)

    def barangays_in_region(self) -> dict[int, np.ndarray]:
        town_region = [self.provinces[t.parent].parent for t in self.towns]
        regions = np.array([town_region[b.parent] for b in self.barangays])
        return {r: np.flatnonzero(regions == r) for r in range(len(self.regions))}

    def sample_points(self, barangay: np.ndarray, rng: np.random.Generator) -> np.ndarray:
        """One random point inside each given barangay's polygon, as an (n, 2) lng/lat array."""
        points = np.empty((len(barangay), 2))
        order = np.argsort(barangay, kind="stable")
        ids, starts, sizes = np.unique(barangay[order], return_index=True, return_counts=True)
        for b, start, size in zip(ids, starts, sizes, strict=True):
            shape = self.shapes[b]
            west, south, east, north = self.barangays[b].bbox
            found = np.empty((0, 2))
            while len(found) < size:
                tries = max(16, (size - len(found)) * 4)
                # Round first, so the published (rounded) point is the one checked to be inside.
                xs = np.round(rng.uniform(west, east, tries), 6)
                ys = np.round(rng.uniform(south, north, tries), 6)
                inside = shapely.contains_xy(shape, xs, ys)
                found = np.vstack([found, np.column_stack([xs[inside], ys[inside]])])
            points[order[start : start + size]] = found[:size]
        return points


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
        area.bbox = tuple(
            round(float(v), 5) for v in (*boxes[:, :2].min(axis=0), *boxes[:, 2:].max(axis=0))
        )
        centers = np.array([k.center for k in kids])
        area.center = tuple(round(float(v), 5) for v in centers.mean(axis=0))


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

    for feature in sorted(features, key=lambda f: f["properties"]["ADM4_PCODE"]):
        p = feature["properties"]
        region_name = dpwh_region(p["ADM1_EN"], p["ADM2_EN"])
        if feature["geometry"] is None:
            continue
        shape = shapely.geometry.shape(feature["geometry"])
        if shape.is_empty:
            continue
        # 10-digit PSGC: 2 region, 3 province, 2 town, 3 barangay digits.
        psgc = str(p.get("psgc_code") or "")
        if len(psgc) != 10:
            psgc = ""
        region = add(regions, "region", region_name, Area(region_name, "", -1))
        province = add(
            provinces,
            "province",
            p["ADM2_PCODE"],
            Area(p["ADM2_EN"], psgc[:5] + "00000" if psgc else "", region),
        )
        town = add(
            towns,
            "town",
            p["ADM3_PCODE"],
            Area(p["ADM3_EN"], psgc[:7] + "000" if psgc else "", province),
        )
        shapely.prepare(shape)
        point = shape.representative_point()
        barangays.append(
            Area(
                p["ADM4_EN"],
                psgc,
                town,
                (round(point.x, 5), round(point.y, 5)),
                tuple(round(v, 6) for v in shape.bounds),
            )
        )
        shapes.append(shape)

    _merge_extent(towns, barangays)
    _merge_extent(provinces, towns)
    _merge_extent(regions, provinces)
    return Geography(regions, provinces, towns, barangays, shapes, country=_country(folder))


def _country(folder: Path):
    """The country's land: the 17 regions joined (regions are large, so no gaps inside)."""
    path = folder / "regions.geojson"
    if not path.exists():
        return None  # optional: without it, the app can't tell a gap from the sea
    features = json.loads(path.read_text(encoding="utf-8"))["features"]
    land = shapely.union_all([shapely.geometry.shape(f["geometry"]).buffer(0) for f in features])
    return land.simplify(COUNTRY_SIMPLIFY)
