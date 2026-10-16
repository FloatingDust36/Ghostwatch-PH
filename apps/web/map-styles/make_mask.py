"""Build ph-mask.geojson: everything outside the Philippines, so the map can show only the country.

The outline is the union of all 17 regions in the PSGC boundaries (BetterGov dataset 23, including
BARMM), widened by a thin sea margin and simplified to keep the file small. Needs the boundaries
downloaded to data/reference/ (see docs/plans/2026-10-16-A13-public-map.md, step 1.2). Run from
apps/web: pnpm map-mask
"""

import json
from pathlib import Path

import shapely

HERE = Path(__file__).parent
REGIONS = (
    HERE.parents[2]
    / "data"
    / "reference"
    / "barangay-boundaries"
    / "v2026.4.13.0"
    / "regions.geojson"
)
OUT = HERE / "ph-mask.geojson"

MARGIN_DEGREES = 0.08  # about 9 km of sea kept around every coast
SIMPLIFY_DEGREES = 0.01  # about 1 km: invisible at country scale, keeps the file small
WORLD = shapely.box(-180, -85, 180, 85)


def main() -> None:
    features = json.loads(REGIONS.read_text(encoding="utf-8"))["features"]
    regions = [shapely.geometry.shape(f["geometry"]) for f in features]
    country = shapely.union_all([r.buffer(0) for r in regions])
    outline = country.buffer(MARGIN_DEGREES).simplify(SIMPLIFY_DEGREES)
    mask = shapely.set_precision(WORLD.difference(outline), 0.0001)
    feature = {
        "type": "Feature",
        "properties": {
            "source": "PSGC boundaries (PSA, NAMRIA) via BetterGov dataset 23, MIT; "
            f"union of {len(regions)} regions, +{MARGIN_DEGREES}° margin, "
            f"simplified {SIMPLIFY_DEGREES}°"
        },
        "geometry": shapely.geometry.mapping(mask),
    }
    OUT.write_text(json.dumps(feature, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {OUT.name}: {OUT.stat().st_size // 1024} KB, {len(regions)} regions")


if __name__ == "__main__":
    main()
