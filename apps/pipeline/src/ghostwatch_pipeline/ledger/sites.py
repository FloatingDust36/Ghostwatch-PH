"""Sites: the distinct spots a project builds at, and where each one with a map point is (A1 step 5,
ADR 0015). Sites without a map point are placed from the record's text in step 6.

**One site.** A component description reads "type of work - what and where" ("Road Widening -
Bato-Bontoc Rd - K1117 + 879 - K1120+000"). Components are one site when the part after the type of
work names the same facility or stretch and their map points are within 1 km, or neither has a map
point. Different facilities are different sites, however close their points: entered roughly, four
different buildings of 19PK0079 share one point.

**Placing a point.** The barangay whose full-detail shape (NAMRIA, ADR 0016) contains it. A point in
no shape (coastal works, rough coordinates) goes to the nearest one, with the distance recorded. A
shape that has no barangay code of its own (land PSA doesn't list as a barangay) places the site in
its city or municipality only.
"""

import csv
import math
import tempfile
from dataclasses import dataclass
from pathlib import Path

import duckdb
import numpy as np
import pyogrio
import shapely

from ghostwatch_pipeline.ledger.placenames import words
from ghostwatch_pipeline.places.psgc import Psgc

SAME_SITE_M = 1000  # metres: farther apart is two sites, even for the same facility
EARTH_M = 6_371_000


def facility(type_of_work: str | None, description: str | None) -> str:
    """What and where a component is: its description without the leading type of work, as
    comparable words."""
    text = description or ""
    kind = (type_of_work or "").strip()
    if kind and text.lower().startswith(kind.lower()):
        rest = text[len(kind) :].lstrip()
        if rest.startswith("-"):
            text = rest[1:]
    return " ".join(words(text))


def metres(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Distance along the ground between two points."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (
        math.sin((p2 - p1) / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    )
    return 2 * EARTH_M * math.asin(math.sqrt(a))


def group(components: list[tuple]) -> list[int]:
    """One project's components (position, facility, lat, lng), in order: the site of each, numbered
    from 1 in order of each site's first component."""
    parent = list(range(len(components)))

    def root(i: int) -> int:
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i

    for i, (_, key_i, lat_i, lng_i) in enumerate(components):
        for j in range(i):
            _, key_j, lat_j, lng_j = components[j]
            if key_i != key_j:
                continue
            both_unplaced = lat_i is None and lat_j is None
            close = (
                lat_i is not None
                and lat_j is not None
                and metres(lat_i, lng_i, lat_j, lng_j) <= SAME_SITE_M
            )
            if both_unplaced or close:
                parent[root(i)] = root(j)
    numbers: dict[int, int] = {}
    return [numbers.setdefault(root(i), len(numbers) + 1) for i in range(len(components))]


@dataclass
class BarangayShapes:
    """Barangay shapes with their PSA codes ("" for land that is no barangay) and their towns'."""

    shapes: np.ndarray
    barangay: np.ndarray
    town: np.ndarray

    def __post_init__(self) -> None:
        self.tree = shapely.STRtree(self.shapes)

    @classmethod
    def read(cls, path: Path) -> "BarangayShapes":
        meta, _, wkb, fields = pyogrio.raw.read(path, columns=["psgc", "town_psgc"])
        columns = dict(zip(meta["fields"], fields, strict=True))
        return cls(
            shapes=shapely.from_wkb(wkb),
            barangay=np.array([c or "" for c in columns["psgc"]], dtype=object),
            town=np.array(columns["town_psgc"], dtype=object),
        )

    def place(self, lngs: np.ndarray, lats: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
        """For each point, the shape it is in (or the nearest one), and how far it is from it in
        metres (0 when inside)."""
        points = shapely.points(lngs, lats)
        found = np.full(len(points), -1)
        inside_point, inside_shape = self.tree.query(points, predicate="within")
        found[inside_point] = inside_shape  # a point on a shared border takes either: same town
        distance = np.zeros(len(points))
        missing = np.flatnonzero(found < 0)
        if len(missing):
            (near_point, near_shape), _ = self.tree.query_nearest(
                points[missing], return_distance=True, all_matches=False
            )
            found[missing[near_point]] = near_shape
            lines = shapely.shortest_line(points[missing[near_point]], self.shapes[near_shape])
            ends = shapely.get_coordinates(lines).reshape(-1, 2, 2)
            distance[missing[near_point]] = [metres(a[1], a[0], b[1], b[0]) for a, b in ends]
        return found, distance


def load(
    con: duckdb.DuckDBPyConnection,
    table: str,
    names: list[str],
    types: list[str],
    rows: list[tuple],
) -> None:
    """A temporary table from Python rows, through a temporary CSV file: inserting row by row, or
    as list parameters, takes minutes for a few hundred thousand rows; reading a file, a second."""
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / f"{table}.csv"
        with open(path, "w", newline="", encoding="utf-8") as f:
            csv.writer(f).writerows(["" if v is None else v for v in row] for row in rows)
        columns = ", ".join(f"'{name}': '{kind}'" for name, kind in zip(names, types, strict=True))
        con.execute(
            f"create temporary table {table} as select * from read_csv('{path.as_posix()}', "
            f"header = false, columns = {{{columns}}}, nullstr = '', quote = '\"', escape = '\"')"
        )


def build_sites(con: duckdb.DuckDBPyConnection, shapes: BarangayShapes, psgc: Psgc) -> dict:
    """Group `components` into `sites` and place those with a map point. Adds each component's
    `site`. Returns the build report's counts."""
    rows = con.execute(
        "select contract_id, position, type_of_work, description, latitude, longitude, region, "
        "province from components order by contract_id, position"
    ).fetchall()
    sites: dict[tuple[str, int], dict] = {}
    assignment = []
    start = 0
    while start < len(rows):
        end = start
        while end < len(rows) and rows[end][0] == rows[start][0]:
            end += 1
        project = rows[start:end]
        numbers = group([(r[1], facility(r[2], r[3]), r[4], r[5]) for r in project])
        for r, site in zip(project, numbers, strict=True):
            assignment.append((r[0], r[1], site))
            entry = sites.setdefault((r[0], site), {"points": [], "region": r[6], "province": r[7]})
            if r[4] is not None:
                entry["points"].append((r[4], r[5]))
        start = end

    keys = list(sites)
    lats = np.array(
        [
            np.mean([p[0] for p in sites[k]["points"]]) if sites[k]["points"] else np.nan
            for k in keys
        ]
    )
    lngs = np.array(
        [
            np.mean([p[1] for p in sites[k]["points"]]) if sites[k]["points"] else np.nan
            for k in keys
        ]
    )
    pinned = np.flatnonzero(~np.isnan(lats))
    shape = np.full(len(keys), -1)
    distance = np.full(len(keys), np.nan)
    shape[pinned], distance[pinned] = shapes.place(lngs[pinned], lats[pinned])

    records = []
    for k, key in enumerate(keys):
        barangay = town = province = region = None
        level = by = None
        if shape[k] >= 0:
            barangay = shapes.barangay[shape[k]] or None
            town = shapes.town[shape[k]]
            province = psgc.province_of(town)
            region = psgc.region_of(town)
            level, by = ("barangay" if barangay else "municipality"), "point"
        records.append(
            (
                key[0],
                key[1],
                None if np.isnan(lats[k]) else float(lats[k]),
                None if np.isnan(lngs[k]) else float(lngs[k]),
                barangay,
                town,
                province,
                region,
                level,
                by,
                None if np.isnan(distance[k]) or distance[k] == 0 else round(float(distance[k])),
                sites[key]["region"],
                sites[key]["province"],
            )
        )
    names = [
        "contract_id", "site", "latitude", "longitude", "psgc_barangay", "psgc_municipality",
        "psgc_province", "psgc_region", "placed_level", "placed_by", "nearest_m", "region_label",
        "province_label",
    ]  # fmt: skip
    types = [
        "varchar",
        "integer",
        "double",
        "double",
        *["varchar"] * 6,
        "integer",
        "varchar",
        "varchar",
    ]
    load(con, "placed", names, types, records)
    con.execute(
        "create table sites as select placed.*, provenance.* from placed, provenance "
        "order by contract_id, site"
    )
    load(
        con,
        "assigned",
        ["contract_id", "position", "site"],
        ["varchar", "integer", "integer"],
        assignment,
    )
    con.execute("alter table components add column site integer")
    con.execute(
        "update components set site = assigned.site from assigned "
        "where components.contract_id = assigned.contract_id "
        "and components.position = assigned.position"
    )

    def count(sql: str) -> int:
        return con.execute(sql).fetchone()[0]

    with_point = count("select count(*) from sites where latitude is not null")
    in_barangay = count(
        "select count(*) from sites where latitude is not null and nearest_m is null "
        "and placed_level = 'barangay'"
    )
    return {
        "sites": count("select count(*) from sites"),
        "with_map_point": with_point,
        "in_a_barangay": in_barangay,
        "in_a_barangay_share": round(in_barangay / with_point, 4) if with_point else None,
        "nearest_barangay": count("select count(*) from sites where nearest_m is not null"),
        "town_only": count("select count(*) from sites where placed_level = 'municipality'"),
        "projects_with_several_sites": count(
            "select count(*) from (select contract_id from sites group by 1 having count(*) > 1)"
        ),
    }
