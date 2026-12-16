"""Build the official places from NAMRIA's shapes and PSA's codes:

uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.places
"""

from ghostwatch_pipeline.places.build import build

build()
