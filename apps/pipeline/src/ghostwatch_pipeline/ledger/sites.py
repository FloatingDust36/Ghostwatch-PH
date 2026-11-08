"""Where each component is (A1 step 5; ADR 0020, ADR 0021, ADR 0024). Each component is one site;
nothing is fused, and nothing is read from `components[].description`.

- **Coordinates inside a barangay shape** (NAMRIA's full-detail shapes, ADR 0016): that barangay
  and its city or municipality; their province and region from PSA. A shape with no barangay code
  (land PSA lists as no barangay) gives the city or municipality only.
- **Coordinates in the water within 15 km of a shape** (the shapes cover land only): the nearest
  shape's barangay, with the distance (`water_m`): municipal waters under RA 8550.
- **No coordinates, or coordinates in the water more than 15 km out:** the place
  `components[].province` names (else `components[].region`), as a whole label matched to PSA;
  never a barangay, city, or municipality. A label naming more than one place ("MAGUINDANAO", now
  two provinces) gives what they share. Far offshore keeps its `water_m` (a red flag, step 6).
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

from ghostwatch_pipeline.ledger.placenames import PlaceNames
from ghostwatch_pipeline.places.psgc import Psgc

MUNICIPAL_WATERS_M = 15_000  # RA 8550 Sec. 4(58): municipal waters reach 15 km from the coastline
EARTH_M = 6_371_000
# Which levels a label may name, in order of preference: a province label "COTABATO" is the
# province, not Cotabato City; "METROPOLITAN MANILA" written as a province is the region.
PROVINCE_LABEL = ("province", "region", "municipality")
REGION_LABEL = ("region",)


def metres(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Distance along the ground between two points."""
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (
        math.sin((p2 - p1) / 2) ** 2
        + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lng2 - lng1) / 2) ** 2
    )
    return 2 * EARTH_M * math.asin(math.sqrt(a))


@dataclass
class BarangayShapes:
    """Barangay shapes with their PSA codes ("" for land that is no barangay) and the codes of the
    cities or municipalities they are in."""

    shapes: np.ndarray
    barangay: np.ndarray
    town: np.ndarray  # the city's or municipality's PSA code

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
        found[inside_point] = inside_shape  # a point on a shared border takes either: same place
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
            f"header = false, columns = {{{columns}}}, nullstr = '', quote = '\"', escape = '\"', "
            "delim = ',', auto_detect = false)"  # stated, not guessed: the file may be empty
        )


LOCATION = [
    ("psgc_barangay", "varchar"),
    ("psgc_municipality", "varchar"),
    ("psgc_province", "varchar"),
    ("psgc_region", "varchar"),
    ("placed_level", "varchar"),
    ("placed_by", "varchar"),
    ("water_m", "integer"),
]


def place_components(
    con: duckdb.DuckDBPyConnection, shapes: BarangayShapes, psgc: Psgc, names: PlaceNames
) -> dict:
    """Add where each component is to `components` (the LOCATION columns). Returns the build
    report's counts."""
    rows = con.execute(
        "select contract_id, position, latitude, longitude, province_label, region_label "
        "from components order by contract_id, position"
    ).fetchall()
    pinned = [k for k, r in enumerate(rows) if r[2] is not None and r[3] is not None]
    shape = np.full(len(rows), -1)
    distance = np.zeros(len(rows))
    if pinned:
        lats = np.array([rows[k][2] for k in pinned], dtype=float)
        lngs = np.array([rows[k][3] for k in pinned], dtype=float)
        shape[pinned], distance[pinned] = shapes.place(lngs, lats)

    placed = []
    for k, (contract_id, position, _, _, province_label, region_label) in enumerate(rows):
        water_m = round(float(distance[k])) if shape[k] >= 0 and distance[k] > 0 else None
        if shape[k] >= 0 and distance[k] <= MUNICIPAL_WATERS_M:
            barangay = shapes.barangay[shape[k]] or None
            town = shapes.town[shape[k]]
            placed.append(
                (
                    contract_id,
                    position,
                    barangay,
                    town,
                    psgc.province_of(town),
                    psgc.region_of(town),
                    "barangay" if barangay else "municipality",
                    "coordinates" if water_m is None else "municipal_waters",
                    water_m,
                )
            )
            continue
        # No coordinates, or far offshore (ADR 0024): the place its own labels name.
        named = names.label(province_label, PROVINCE_LABEL) or names.label(
            region_label, REGION_LABEL
        )
        code = names.shared(named)
        if code is None:
            placed.append((contract_id, position, *[None] * 6, water_m))
            continue
        _, municipality, province, region = names.codes(code)
        placed.append(
            (
                contract_id,
                position,
                None,  # never a barangay from a label
                municipality,  # only when the label names a city in no province
                province,
                region,
                names.places[code].level,
                "labels",
                water_m,  # set when far offshore
            )
        )

    load(
        con,
        "placed",
        ["contract_id", "position", *(name for name, _ in LOCATION)],
        ["varchar", "integer", *(kind for _, kind in LOCATION)],
        placed,
    )
    provenance = ("source", "snapshot_id", "retrieved_at", "ingested_by")
    con.execute(
        f"""
        create or replace table components as
        select c.* exclude ({", ".join(provenance)}),
               {", ".join(f"p.{name}" for name, _ in LOCATION)},
               {", ".join(f"c.{name}" for name in provenance)}
        from components c
        join placed p using (contract_id, position)
        order by contract_id, position
        """
    )

    def count(sql: str) -> int:
        return con.execute(sql).fetchone()[0]

    with_coordinates = len(pinned)
    on_land = count("select count(*) from components where placed_by = 'coordinates'")
    by = dict(
        con.execute(
            "select coalesce(placed_by, 'nowhere'), count(*) from components group by 1"
        ).fetchall()
    )
    return {
        "components": len(rows),
        "with_coordinates": with_coordinates,
        "in_a_barangay_shape": on_land,
        "in_a_barangay_shape_share": round(on_land / with_coordinates, 4)
        if with_coordinates
        else None,
        "placed_by": by,
        "placed_level": dict(
            con.execute(
                "select coalesce(placed_level, 'none'), count(*) from components group by 1"
            ).fetchall()
        ),
    }
