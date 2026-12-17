"""Build the official places: NAMRIA's barangay shapes (HDX COD-AB) with PSA's codes and names.

Writes, to data/reference/places/<release>/:
    barangays.geojson   every barangay: shape (shared borders simplified together), PSA code
                        and name, and its municipality, province, and region
    towns.geojson       every municipality's outline at full detail (drawn when it is in focus)
    barangays-detail.fgb  every barangay's shape at full detail (drawn when it is in focus),
                        FlatGeobuf: same barangays as barangays.geojson, ~10x faster to read
    country.geojson     the country's land, for telling land from sea
    match-report.csv    how each shape got its code, and everything left unmatched
    PROVENANCE.json     the sources and settings used

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.places
"""

import csv
import json
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import pyogrio
import shapely

from ghostwatch_pipeline.paths import HDX_BOUNDARIES, PLACES, PSGC_CHANGES, PSGC_DATAFILE
from ghostwatch_pipeline.places.match import Shape, match, norm
from ghostwatch_pipeline.places.psgc import read_changes, read_psgc

# Degrees (~100 m): shared borders are simplified once, for both neighbors. Chosen by measuring:
# 4.2 MB compressed for the browser (50 m: 6.2 MB; unsimplified: 70-90 MB).
TOLERANCE = 0.001
COUNTRY_TOLERANCE = 0.002  # ~200 m: plenty for telling land from sea
TOWN_GRID = 0.00001  # ~1 m: full-detail municipality outlines snapped to the published precision


def log(message: str) -> None:
    print(f"[{time.strftime('%H:%M:%S')}] {message}", flush=True)


def read_layer(gdb: Path, layer: str, columns: list[str]) -> tuple[dict[str, Any], Any]:
    """A layer's attribute columns and shapes (shapely), straight from the geodatabase. Columns
    come back in the layer's own order, so they're matched up by name."""
    meta, _, wkb, fields = pyogrio.raw.read(gdb, layer=layer, columns=columns)
    return dict(zip(meta["fields"], fields, strict=True)), shapely.from_wkb(wkb)


def build(out: Path = PLACES, tolerance: float = TOLERANCE) -> dict:
    log("reading PSA's PSGC and summary of changes")
    psgc = read_psgc(PSGC_DATAFILE)
    changes = read_changes(PSGC_CHANGES)

    log("reading NAMRIA's barangay shapes")
    gdb = next(HDX_BOUNDARIES.rglob("*.gdb"))
    while any(child.suffix == ".gdb" for child in gdb.iterdir()):  # zip folders nest the .gdb
        gdb = next(child for child in gdb.iterdir() if child.suffix == ".gdb")
    columns = ["adm4_pcode", "adm4_name", "adm3_pcode", "adm3_name", "adm2_name"]
    fields, geoms = read_layer(gdb, "phl_admin4", columns)
    shapes = [
        Shape(code.removeprefix("PH"), name, town, town_code)
        for code, name, town, town_code in zip(
            fields["adm4_pcode"],
            fields["adm4_name"],
            fields["adm3_name"],
            fields["adm3_pcode"],
            strict=True,
        )
    ]
    geographic_province = list(fields["adm2_name"])
    log(f"{len(shapes)} shapes; matching to {len(psgc.barangays())} PSA barangays")
    result = match(shapes, psgc, changes)
    for reason, count in sorted(result.reasons().items()):
        log(f"  {reason}: {count}")
    log(f"  PSA barangays with no shape: {len(result.no_shape)}")

    log(f"simplifying shared borders together (tolerance {tolerance}°)")
    full = shapely.make_valid(geoms)  # kept unsimplified for the towns' outlines
    polygonal = shapely.get_type_id(full) >= 3
    geoms = full.copy()
    geoms[polygonal] = shapely.coverage_simplify(full[polygonal], tolerance)

    # Each output barangay: its PSA code ("" when it has none), name, and shape indexes.
    entries: list[tuple[str, str, list[int]]] = []
    for i, (code, _) in result.codes.items():
        entries.append((code, psgc.names[code], [i]))
    for code, indexes in result.merged.items():
        entries.append((code, psgc.names[code], indexes))
    for i, (name, _) in result.divided.items():
        entries.append(("", name, [i]))
    entries.extend(("", shapes[i].name, [i]) for i in result.unmatched)

    # Municipalities, provinces, and regions come from PSA. A city outside any province (all of
    # NCR, and highly urbanized and independent cities) is placed in its geographic province, as
    # people say it ("Bacolod City, Negros Occidental"). Shapes with no code take their HDX
    # municipality's.
    provinces_by_name = {
        norm(psgc.names[c]): c for c, level in psgc.levels.items() if level == "Prov"
    }
    town_of_hdx: dict[str, Counter] = defaultdict(Counter)
    for code, _, indexes in entries:
        if code:
            for i in indexes:
                town_of_hdx[shapes[i].town_code][code] += 1

    def place(code: str, i: int) -> dict | None:
        if not code:
            siblings = town_of_hdx.get(shapes[i].town_code)
            if not siblings:
                return None
            code = siblings.most_common(1)[0][0]
        town = psgc.town_of(code)
        region = psgc.region_of(code)
        province = psgc.province_of(code)
        if province is None:  # only a same-named province in the same region (not, e.g.,
            # Cotabato for BARMM's new municipalities carved out of it)
            candidate = provinces_by_name.get(norm(geographic_province[i]))
            province = candidate if candidate and psgc.region_of(candidate) == region else None
        return {
            "region": psgc.names[region],
            "region_psgc": region,
            "province": psgc.names[province] if province else geographic_province[i],
            "province_psgc": province or "",
            "province_key": province or f"{region}:{geographic_province[i]}",
            "town": psgc.names[town],
            "town_psgc": town,
        }

    features, skipped, detail = [], 0, []
    for code, name, indexes in sorted(entries, key=lambda e: (e[0] or "~", e[1])):
        where = place(code, indexes[0])
        if where is None:
            skipped += 1
            continue
        shape = geoms[indexes[0]] if len(indexes) == 1 else shapely.union_all(geoms[indexes])
        if shape is None or shape.is_empty:
            skipped += 1
            continue
        features.append(
            {
                "type": "Feature",
                "properties": {"name": name, "psgc": code, **where},
                "geometry": shapely.geometry.mapping(shape),
            }
        )
        detail.append((name, code, where["town_psgc"], indexes))
    log(f"{len(features)} barangays written ({skipped} skipped: no place or no shape)")

    # Each municipality's outline at full detail (its barangays and other land joined,
    # unsimplified): the border drawn when a municipality is in focus, fetched only for it.
    log("joining each municipality's barangays at full detail")
    town_members: dict[str, list[int]] = defaultdict(list)
    for code, _, indexes in entries:
        where = place(code, indexes[0])
        if where:
            town_members[where["town_psgc"]].extend(indexes)
    for i in result.not_barangays:
        where = place("", i)
        if where:
            town_members[where["town_psgc"]].append(i)
    town_features = [
        {
            "type": "Feature",
            "properties": {"town_psgc": town},
            # On a ~1 m grid (5 decimals, as published): same lines, far smaller files.
            "geometry": shapely.geometry.mapping(
                shapely.set_precision(shapely.union_all(full[members]), TOWN_GRID)
            ),
        }
        for town, members in sorted(town_members.items())
    ]

    # Each barangay at full detail (on the same ~1 m grid): the border drawn when it is in focus.
    log("writing each barangay at full detail")
    detail_shapes = []
    for _, _, _, indexes in detail:
        whole = full[indexes[0]] if len(indexes) == 1 else shapely.union_all(full[indexes])
        parts = [p for p in shapely.get_parts(whole) if p.geom_type == "Polygon"]
        detail_shapes.append(shapely.set_precision(shapely.multipolygons(parts), TOWN_GRID))

    log("joining the barangays into the country's land")
    land = shapely.simplify(shapely.coverage_union_all(geoms[polygonal]), COUNTRY_TOLERANCE)

    out.mkdir(parents=True, exist_ok=True)
    (out / "barangays.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": features}, ensure_ascii=False),
        encoding="utf-8",
    )
    (out / "towns.geojson").write_text(
        json.dumps({"type": "FeatureCollection", "features": town_features}),
        encoding="utf-8",
    )
    detail_path = out / "barangays-detail.fgb"
    detail_path.unlink(missing_ok=True)
    pyogrio.raw.write(
        detail_path,
        shapely.to_wkb(np.array(detail_shapes, dtype=object)),
        [np.array([d[i] for d in detail], dtype=object) for i in range(3)],
        ["name", "psgc", "town_psgc"],
        driver="FlatGeobuf",
        geometry_type="MultiPolygon",
        crs="EPSG:4326",
    )
    (out / "country.geojson").write_text(
        json.dumps(
            {"type": "Feature", "properties": {}, "geometry": shapely.geometry.mapping(land)}
        ),
        encoding="utf-8",
    )
    with open(out / "match-report.csv", "w", newline="", encoding="utf-8-sig") as f:
        w = csv.writer(f)
        w.writerow(["result", "psa_code", "psa_name", "shape_code", "shape_name", "shape_town"])
        for i, (code, reason) in sorted(result.codes.items()):
            if reason != "same code":
                s = shapes[i]
                w.writerow([reason, code, psgc.names[code], s.code, s.name, s.town])
        for code, indexes in result.merged.items():
            for i in indexes:
                s = shapes[i]
                w.writerow(["merged", code, psgc.names[code], s.code, s.name, s.town])
        for i, (name, parts) in result.divided.items():
            s = shapes[i]
            w.writerow(["divided", " ".join(parts), name, s.code, s.name, s.town])
        for i in result.not_barangays:
            s = shapes[i]
            w.writerow(["not a barangay (kept as land only)", "", "", s.code, s.name, s.town])
        for i in result.unmatched:
            s = shapes[i]
            w.writerow(["unmatched shape (kept, no code)", "", "", s.code, s.name, s.town])
        for code in result.no_shape:
            w.writerow(["PSA barangay with no shape", code, psgc.names[code], "", "",
                        psgc.names.get(psgc.town_of(code), "")])  # fmt: skip
    provenance = {
        "shapes": "NAMRIA and PSA via OCHA HDX COD-AB cod-ab-phl v03 (CC BY-IGO 3.0)",
        "shapes_source": str(HDX_BOUNDARIES.relative_to(PLACES.parents[2])),
        "codes": "PSA PSGC publication datafile and summary of changes",
        "codes_source": str(PSGC_DATAFILE.parent.relative_to(PLACES.parents[2])),
        "tolerance_degrees": tolerance,
        "counts": dict(result.reasons()),
        "no_shape": len(result.no_shape),
        "barangays_written": len(features),
        "built_at": time.strftime("%Y-%m-%d"),
    }
    (out / "PROVENANCE.json").write_text(json.dumps(provenance, indent=2) + "\n", encoding="utf-8")
    log(f"wrote {out}")
    return provenance


if __name__ == "__main__":
    build()
