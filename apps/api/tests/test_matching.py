"""Suggesting a report's project by plain rules (ADR 0027), on the real published projects."""

import pytest
from ghostwatch_api.matching import match, words
from ghostwatch_api.projects import projects

try:
    DATA = projects()
except FileNotFoundError:
    DATA = None
needs_data = pytest.mark.skipif(DATA is None, reason="no published data on this computer")

# 24MC0100's first site: Brgy. New Alimodian, Matalam, Cotabato.
NEW_ALIMODIAN = (7.2546, 124.99802)
RAINWATER = (
    "The rainwater collector system listed here is not at the barangay hall; nothing was built."
)


def test_words_skip_filler_and_accents():
    assert words("Yung tulay sa may Las Piñas, hindi pa tapos!") == {
        "tulay",
        "las",
        "pinas",
        "tapos",
    }


@needs_data
def test_the_project_the_reporter_named_is_the_match():
    found = match(DATA, *NEW_ALIMODIAN, RAINWATER, "24MC0100")
    assert (found.contract_id, found.confidence) == ("24MC0100", 1.0)
    assert found.candidates[0].distance_km == 0.0


@needs_data
def test_a_named_project_comes_first_with_the_projects_near_the_pin_beside_it():
    found = match(DATA, *NEW_ALIMODIAN, RAINWATER, "24MC0100")
    assert len(found.candidates) == 5
    assert len({c.contract_id for c in found.candidates}) == 5


@needs_data
def test_a_far_named_project_does_not_hide_the_nearby_ones():
    found = match(DATA, 14.8433, 120.8114, "The drainage canal was never finished.", "24MC0100")
    assert found.contract_id == "24MC0100"
    assert found.candidates[0].contract_id == "24MC0100"
    assert found.candidates[0].distance_km > 100
    assert len(found.candidates) == 5
    assert all(c.distance_km < 10 for c in found.candidates[1:])


@needs_data
def test_a_clear_leader_is_suggested_without_a_name():
    found = match(DATA, *NEW_ALIMODIAN, RAINWATER, None)
    assert found.contract_id == "24MC0100"
    assert len(found.candidates) == 5
    assert found.candidates[0].score - found.candidates[1].score >= 0.15


@needs_data
def test_a_vague_report_in_a_busy_place_is_left_to_a_reviewer():
    found = match(DATA, 14.8433, 120.8114, "The drainage canal was never finished.", None)
    assert found.contract_id is None  # Malolos City: many projects close together
    assert len(found.candidates) == 5


@needs_data
def test_far_from_every_project_there_are_no_candidates():
    found = match(DATA, 14.0, 117.0, "A seawall that is not there.", None)  # West Philippine Sea
    assert (found.contract_id, found.candidates) == (None, [])


@needs_data
def test_an_unknown_project_id_falls_back_to_the_pin():
    found = match(DATA, *NEW_ALIMODIAN, RAINWATER, "ZZ999999")
    assert found.contract_id == "24MC0100"
