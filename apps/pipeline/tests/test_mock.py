"""The mock dataset mirrors the real data's shape and quirks, and is safe (A13 spec)."""

import json
import re

import numpy as np
import pytest
import shapely
from ghostwatch_pipeline.mock import generate
from ghostwatch_pipeline.publish import format as fmt

REAL_ID = re.compile(r"^[0-9A-Z]{8}$")


def share(records, test) -> float:
    return sum(1 for r in records if test(r)) / len(records)


def codes(record) -> list[str]:
    return [s["code"] for s in (record["risk"] or {}).get("signals", [])]


@pytest.fixture(scope="module")
def records(result):
    return result.snapshot.records


@pytest.fixture(scope="module")
def points(result):
    return result.snapshot.projects


@pytest.fixture(scope="module")
def sites(result):
    return result.snapshot.sites


def site_rows(sites) -> dict[int, list[int]]:
    """Each project's rows in the sites table."""
    rows: dict[int, list[int]] = {}
    for row, project in enumerate(sites["project"]):
        rows.setdefault(int(project), []).append(row)
    return rows


# --- Quirks of the real data ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("label", "test", "expected", "tolerance"),
    [
        ("mapped", lambda r: r["location_method"] == "coordinates", 0.864, 0.015),
        ("several sites", lambda r: len(r["sites"]) > 1, 0.04, 0.02),
        ("no sites", lambda r: not r["sites"], 0.027, 0.008),
        ("award date missing", lambda r: r["date_of_award"] is None, 0.281, 0.02),
        ("contractor missing", lambda r: r["contractor_raw"] is None, 0.027, 0.008),
        ("award missing", lambda r: r["award_amount"] is None, 0.027, 0.008),
        ("single bidder", lambda r: "few_bidders" in codes(r), 0.18, 0.02),
        ("near ceiling", lambda r: "near_ceiling" in codes(r), 0.117, 0.015),
    ],
)
def test_rates_match_the_real_data(records, label, test, expected, tolerance):
    assert share(records, test) == pytest.approx(expected, abs=tolerance), label


def test_missing_values_are_null_never_zero(records):
    for r in records:
        if r["contractor_raw"] is None:
            assert r["award_amount"] is None and r["bidders"] == []
        assert r["award_amount"] != 0
    assert all(r["report_count"] is None for r in records)


def test_category_tail_is_grouped(records):
    groups = {r["category_group"] for r in records}
    assert groups <= set(fmt.CATEGORY_GROUPS)
    assert "Other" in groups
    assert len({r["category"] for r in records}) > 50  # the messy long tail is present


def test_excluded_fields_never_appear(records):
    for name in ("amountPaid", "amount_paid", "verified", "is_verified_by_dpwh"):
        assert all(name not in r for r in records)


# --- Safety -----------------------------------------------------------------------------------


def test_ids_cannot_collide_with_real_ones(records):
    for r in records:
        assert re.fullmatch(r"MOCK-\d{6}", r["contract_id"])
        assert not REAL_ID.match(r["contract_id"])


def test_contractor_ids_are_outside_the_real_range(records):
    ids = {int(b["pcab_id"]) for r in records for b in r["bidders"]}
    assert min(ids) >= 900_001  # real IDs run 108–59,636


def test_document_links_never_point_to_a_real_host(records):
    for r in records:
        for key in ("contract_agreement_url", "notice_of_award_url", "notice_to_proceed_url",
                    "advertisement_url"):  # fmt: skip
            if r[key]:
                assert r[key].startswith("https://documents.mock.invalid/")


def test_generation_is_deterministic(geo, profile):
    first = generate.generate(profile, geo, count=2_000)
    second = generate.generate(profile, geo, count=2_000)
    assert json.dumps(first.snapshot.records) == json.dumps(second.snapshot.records)


# --- Geography --------------------------------------------------------------------------------


def test_every_point_is_inside_its_barangay(records, geo):
    shape_by_psgc = {b.psgc: s for b, s in zip(geo.barangays, geo.shapes, strict=True)}
    for r in records:
        for site in r["sites"]:
            if site["latitude"] is not None:
                shape = shape_by_psgc[site["psgc_barangay"]]
                assert shapely.contains_xy(shape, site["longitude"], site["latitude"])


def test_location_method_says_what_the_sites_have(records):
    for r in records:
        pinned = [s["latitude"] is not None for s in r["sites"]]
        if not r["sites"]:
            assert r["location_method"] == "none"
        elif all(pinned):
            assert r["location_method"] == "coordinates"
        else:
            assert r["location_method"] == "text" and not any(pinned)


def test_only_projects_not_yet_bid_have_no_sites(records):
    for r in records:
        assert (not r["sites"]) == (r["status"] == "For Procurement")


def test_contracts_can_cover_several_sites_and_several_parts(records):
    several_sites = [r for r in records if len(r["sites"]) > 1]
    several_parts = [r for r in records if any(len(s["components"]) > 1 for s in r["sites"])]
    assert several_sites and several_parts
    assert any("SITES)" in r["description"] for r in several_sites)


def test_the_handling_office_is_never_the_location(records):
    head_office = [r for r in records if r["office_region"] == generate.CENTRAL_OFFICE]
    assert head_office
    regions = {"Region III", "National Capital Region"}
    for r in records:
        assert all(s["region"] in regions for s in r["sites"])  # real regions only
    assert {s["region"] for r in head_office for s in r["sites"]} == regions


def test_label_mixups_are_flagged_and_the_map_point_decides(records, sites, result, geo):
    rows = site_rows(sites)
    flagged = 0
    for i, r in enumerate(records):
        for s in (r["risk"] or {}).get("signals", []):
            if s["code"] != "location_mismatch":
                continue
            flagged += 1
            assert s["labelled"] != s["found"] and s["by"] == "map point"
            for j in s["sites"]:
                site = r["sites"][j]
                assert site["province"] == s["labelled"].upper()
                assert site["latitude"] is not None
                where = geo.provinces[int(sites["province"][rows[i][j]])].name
                assert where == s["found"]  # filters count it where the point is
    assert flagged > 0


def test_sites_table_matches_records(records, sites, result):
    rows = site_rows(sites)
    assert list(sites["project"]) == sorted(sites["project"])  # ordered by project
    for i, r in enumerate(records):
        mine = rows.get(i, [])
        assert len(mine) == len(r["sites"])
        for row, site in zip(mine, r["sites"], strict=True):
            assert np.isnan(sites["lat"][row]) == (site["latitude"] is None)
            known_town = sites["municipality"][row] != fmt.NO_MUNICIPALITY
            assert known_town == (site["psgc_municipality"] is not None)
            known_barangay = sites["barangay"][row] != fmt.NO_BARANGAY
            assert known_barangay == (site["psgc_barangay"] is not None)


# --- Signals and scores -----------------------------------------------------------------------


def test_signals_carry_their_evidence(records, sites, result):
    rows = site_rows(sites)
    for i, r in enumerate(records):
        for s in (r["risk"] or {}).get("signals", []):
            if s["code"] == "few_bidders":
                assert len(r["bidders"]) == 1
            elif s["code"] == "near_ceiling":
                assert r["award_amount"] / r["abc"] >= 0.99
            elif s["code"] == "fast_finish":
                assert s["days"] < 0.3 * s["peer_median_days"]
                built = result.snapshot.regions[int(sites["region"][rows[i][0]])]
                assert r["category_group"] in s["peers"] and built in s["peers"]
            elif s["code"] == "near_duplicate":
                assert generate.NEAR_DUPLICATE_MIN <= s["similarity"] < 1.0
            elif s["code"] == "doc_mismatch":
                assert s["document_value"] != s["record_value"]


def test_projects_in_procurement_are_not_scored(records, points):
    for i, r in enumerate(records):
        if r["status"] == "For Procurement":
            assert r["risk"] is None
            assert points["band"][i] == fmt.NOT_SCORED
            assert points["score"][i] == fmt.NOT_SCORED


def test_every_band_occurs_with_the_top_band_rare(points):
    scored = points["band"][points["band"] != fmt.NOT_SCORED]
    shares = np.bincount(scored, minlength=3) / len(scored)
    assert shares[0] > 0.6 and 0.01 < shares[2] < 0.1


def test_points_match_records(records, points):
    for i, r in enumerate(records):
        bits = int(points["signals"][i])
        assert {fmt.SIGNALS[k] for k in range(len(fmt.SIGNALS)) if bits >> k & 1} == set(codes(r))
        if r["risk"]:
            assert points["band"][i] == r["risk"]["band"]
            assert points["score"][i] == fmt.encode_score(r["risk"]["score"])
        assert fmt.CATEGORY_GROUPS[points["category_group"][i]] == r["category_group"]
