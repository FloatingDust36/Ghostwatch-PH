"""Reading the official places build (ADR 0016) into what the ledger's checks need: the barangay
shapes, and each city's geographic province. The checks themselves are in packages/core."""

from pathlib import Path

import numpy as np
import pyogrio
import shapely
from ghostwatch_core.ledger.sites import BarangayShapes


def read_barangay_shapes(path: Path) -> BarangayShapes:
    """Every barangay shape in the places build's FlatGeobuf file."""
    meta, _, wkb, fields = pyogrio.raw.read(path, columns=["psgc", "town_psgc"])
    columns = dict(zip(meta["fields"], fields, strict=True))
    return BarangayShapes(
        shapes=shapely.from_wkb(wkb),
        barangay=np.array([c or "" for c in columns["psgc"]], dtype=object),
        town=np.array(columns["town_psgc"], dtype=object),
    )


def geographic_provinces(places: Path) -> dict[str, str]:
    """For each city or municipality, the province it lies in, including cities PSA puts in no
    province (the official places build records their geographic province)."""
    meta, _, _, fields = pyogrio.raw.read(
        places / "barangays.geojson", columns=["town_psgc", "province_psgc"], read_geometry=False
    )
    columns = dict(zip(meta["fields"], fields, strict=True))
    return {
        town: province
        for town, province in zip(columns["town_psgc"], columns["province_psgc"], strict=True)
        if province
    }
