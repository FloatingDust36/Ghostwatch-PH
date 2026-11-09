"""The real data every ledger test runs on (ADR 0025): the raw snapshot, the official places, and
the ledger built from them once per test run. No test writes its own records, places, or shapes;
tests are skipped on a computer without the real data."""

import pytest
from ghostwatch_core.ledger.raw import connect, open_raw
from ghostwatch_pipeline.ledger.build import Reference, build_with
from ghostwatch_pipeline.paths import HF_SNAPSHOT, PLACES, PSGC_DATAFILE

HAS_RAW = HF_SNAPSHOT.exists()
HAS_PLACES = (PLACES / "barangays-detail.fgb").exists() and PSGC_DATAFILE.exists()


@pytest.fixture(scope="session")
def raw():
    """The raw snapshot as downloaded (checked unchanged when opened)."""
    if not HAS_RAW:
        pytest.skip("real snapshot not downloaded")
    return open_raw(HF_SNAPSHOT)


@pytest.fixture(scope="session")
def reference():
    """The official places: PSA's names and codes, NAMRIA's barangay shapes."""
    if not HAS_PLACES:
        pytest.skip("official places or PSGC not available")
    return Reference.load(PLACES, PSGC_DATAFILE)


@pytest.fixture(scope="session")
def ledger(raw, reference):
    """The whole ledger built from the real snapshot and places: (connection, build report).
    Tests only read it."""
    con = connect(raw, "test")
    return con, build_with(con, reference)
