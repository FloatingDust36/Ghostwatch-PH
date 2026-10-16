import pytest
from ghostwatch_pipeline.mock import generate
from ghostwatch_pipeline.mock.fixture import squares, squares_profile
from ghostwatch_pipeline.mock.geography import Geography


@pytest.fixture(scope="session")
def geo() -> Geography:
    return squares()


@pytest.fixture(scope="session")
def profile() -> dict:
    return squares_profile()


@pytest.fixture(scope="session")
def result(geo, profile) -> generate.Result:
    return generate.generate(profile, geo, count=20_000)
