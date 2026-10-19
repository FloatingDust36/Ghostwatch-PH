"""A tiny snapshot on a made-up square geography, for tests on both sides of the format.

The web app's tests read the committed copy in apps/web/src/data/__fixtures__/snapshot/; a
pipeline test fails if that copy no longer matches what this module writes. Regenerate with:

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.mock.fixture
"""

import shapely

from ghostwatch_pipeline.mock import generate
from ghostwatch_pipeline.mock.geography import Area, Geography
from ghostwatch_pipeline.paths import REPO_ROOT
from ghostwatch_pipeline.publish import format as fmt

WEB_FIXTURE = REPO_ROOT / "apps" / "web" / "src" / "data" / "__fixtures__" / "snapshot"
COUNT = 520  # two detail chunks: one full, one partial


def squares() -> Geography:
    """Two regions (north to south, as in the real data), each one province with two towns of
    three 0.01° square barangays."""
    regions = [
        Area("National Capital Region", "", -1, (121.0, 14.6), (120.95, 14.55, 121.1, 14.7)),
        Area("Region III", "", -1, (120.8, 14.8), (120.7, 14.7, 120.9, 14.9)),
    ]
    provinces = [
        Area("Bulacan", "0301400000", 1, (120.8, 14.8), (120.7, 14.7, 120.9, 14.9)),
        Area("Metropolitan Manila", "1307400000", 0, (121.0, 14.6), (120.95, 14.55, 121.1, 14.7)),
    ]
    town_names = [["City of Malolos (Capital)", "Hagonoy"], ["Quezon City", "City of Manila"]]
    towns, barangays, shapes = [], [], []
    for p, province in enumerate(provinces):
        for t, name in enumerate(town_names[p]):
            west0 = province.bbox[0] + 0.05 * t
            south = province.bbox[1]
            towns.append(
                Area(
                    name,
                    f"{province.psgc[:5]}{t + 1:02d}000",
                    p,
                    (west0 + 0.017, south + 0.005),
                    (west0, south, west0 + 0.034, south + 0.01),
                )
            )
            for k in range(3):
                west = west0 + 0.012 * k
                box = (west, south, west + 0.01, south + 0.01)
                shape = shapely.box(*box)
                shapely.prepare(shape)
                barangays.append(
                    Area(
                        f"Barangay {k + 1}",
                        f"{province.psgc[:5]}{t + 1:02d}{k + 1:03d}",
                        len(towns) - 1,
                        (west + 0.005, south + 0.005),
                        box,
                    )
                )
                shapes.append(shape)
    # Land: each town's strip, slightly wider than its squares, so the gaps between squares are
    # land (as in the real data) and everything else is sea.
    country = shapely.union_all([shapely.box(*t.bbox).buffer(0.002) for t in towns])
    town_shapes = [shapely.box(*t.bbox) for t in towns]
    return Geography(
        regions,
        provinces,
        towns,
        barangays,
        shapes,
        country=country,
        town_shapes=town_shapes,
        barangay_detail=shapes,  # squares need no simplifying
    )


def squares_profile() -> dict:
    """The real profile, restricted to the regions the square geography has."""
    profile = generate.load_profile()
    built = {"Region III", "National Capital Region"}
    offices = built | {generate.CENTRAL_OFFICE}
    profile["office_region"] = {k: v for k, v in profile["office_region"].items() if k in offices}
    profile["offices"] = [d for d in profile["offices"] if d["region"] in offices]
    profile["site_region"] = [
        r for r in profile["site_region"] if r["office"] in offices and r["site"] in built
    ]
    return profile


def build() -> fmt.Snapshot:
    return generate.generate(squares_profile(), squares(), count=COUNT).snapshot


def main() -> None:
    fmt.write(build(), WEB_FIXTURE)
    print(f"wrote {WEB_FIXTURE}")


if __name__ == "__main__":
    main()
