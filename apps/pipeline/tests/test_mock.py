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
    return result.snapshot.points


# --- Quirks of the real data ------------------------------------------------------------------


@pytest.mark.parametrize(
    ("label", "test", "expected", "tolerance"),
    [
        ("mapped", lambda r: r["latitude"] is not None, 0.864, 0.015),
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
        if r["latitude"] is not None:
            shape = shape_by_psgc[r["psgc_barangay"]]
            assert shapely.contains_xy(shape, r["longitude"], r["latitude"])


def test_unmapped_projects_say_how_they_were_located(records):
    for r in records:
        if r["latitude"] is None:
            assert r["location_method"] in ("text", "none")
            assert (r["psgc_municipality"] is None) == (r["location_method"] == "none")
        else:
            assert r["location_method"] == "coordinates"


# --- Signals and scores -----------------------------------------------------------------------


def test_signals_carry_their_evidence(records):
    for r in records:
        for s in (r["risk"] or {}).get("signals", []):
            if s["code"] == "few_bidders":
                assert len(r["bidders"]) == 1
            elif s["code"] == "near_ceiling":
                assert r["award_amount"] / r["abc"] >= 0.99
            elif s["code"] == "fast_finish":
                assert s["days"] < 0.3 * s["peer_median_days"]
                assert r["category_group"] in s["peers"] and r["region"] in s["peers"]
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
        assert np.isnan(points["lat"][i]) == (r["latitude"] is None)
