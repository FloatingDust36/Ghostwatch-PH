"""Where each project is (A1 step 7), checked on the real ledger.

No real example, so untested (A1 plan, step 11): a project whose components have neither
coordinates nor labels (every project with components is placed somewhere)."""

import pytest


def located(con, contract_id):
    return con.execute(
        "select regions, provinces, location_method from projects where contract_id = ?",
        [contract_id],
    ).fetchone()


@pytest.mark.parametrize(
    ("contract_id", "where"),
    [
        # Components in two regions (Northern Mindanao and Caraga), placed by their coordinates
        ("15K00318", (["1000000000", "1600000000"], ["1004300000", "1600300000"], "coordinates")),
        # Handled by the Central Office: where its component is (Pampanga), not where the office is
        ("19C00039", (["0300000000"], ["0305400000"], "coordinates")),
        # In Davao City, a city in no province
        ("24L00020", (["1100000000"], [], "coordinates")),
        # Only in the water near Tacloban City: still placed by its coordinates
        ("24I00397", (["0800000000"], [], "coordinates")),
        # No coordinates: the province its labels name
        ("15AD0157", (["0100000000"], ["0102900000"], "labels")),
        # No components
        ("25P00040", ([], [], "none")),
    ],
)
def test_every_place_a_projects_components_are_in(ledger, contract_id, where):
    con, _ = ledger
    assert located(con, contract_id) == where


def test_counts(ledger):
    _, report = ledger
    counts = report["location"]
    # Every project with coordinates on land or within 15 km of it; 39 projects whose only
    # coordinates are far offshore count at their labels (ADR 0024).
    assert counts["location_method"] == {
        "coordinates": 214_708,
        "labels": 26_922,
        "none": 6_791,  # every project with no components, and only those
    }
    assert counts["projects_in_several_regions"] == 132
    assert counts["projects_in_several_provinces"] == 301
