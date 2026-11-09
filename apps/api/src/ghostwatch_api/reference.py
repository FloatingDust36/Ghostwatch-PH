"""What the ledger's checks need, for one project at a time on the server (A17, ADR 0031):

- PSA's names and levels, and each city's geographic province: one JSON file in Supabase's
  private `reference` bucket (`python -m ghostwatch_pipeline.reference`), loaded once;
- the barangays near a project's sites: the map's own published outlines (one file per city or
  municipality, barangays at full detail), only those within reach of the sites.
"""

import json
from collections import OrderedDict
from functools import cache

import numpy as np
import shapely
from ghostwatch_core.documents.compare import PlaceIndex, place_index
from ghostwatch_core.ledger.placenames import PlaceNames
from ghostwatch_core.ledger.redflags import LabelCheck
from ghostwatch_core.ledger.sites import BarangayShapes
from ghostwatch_core.places.psgc import Psgc

from ghostwatch_api.projects import data_source, read_data
from ghostwatch_api.supabase import Supabase

# Municipal waters reach 15 km from the shore (ADR 0021): every barangay a site may be judged by
# lies in a city or municipality whose box comes within this many degrees (about 17 km).
REACH = 0.155
# Outlines kept in memory between runs, the most recently used (one can be tens of megabytes; the
# free server has 512 MB).
KEEP_OUTLINES = 24


class Reference:
    def __init__(self, names: PlaceNames, psgc: Psgc, labels: LabelCheck, places: dict) -> None:
        self.names = names
        self.psgc = psgc
        self.labels = labels
        self.places = places
        self.index: PlaceIndex = place_index(places)
        self._outlines: OrderedDict[int, dict | None] = OrderedDict()
        self._barangays: list[dict] | None = None

    def _outline(self, k: int) -> dict | None:
        if k in self._outlines:
            self._outlines.move_to_end(k)
        else:
            source = data_source()
            folder = map_manifest()["municipality_outlines"]
            try:
                self._outlines[k] = json.loads(read_data(source, f"{folder}/{k:04d}.json"))
            except (OSError, ValueError):
                self._outlines[k] = None
            while len(self._outlines) > KEEP_OUTLINES:
                self._outlines.popitem(last=False)
        return self._outlines[k]

    def _barangay_codes(self) -> list[dict]:
        if self._barangays is None:
            self._barangays = json.loads(read_data(data_source(), "barangays.json"))
        return self._barangays

    def shapes_near(self, lngs: list[float], lats: list[float]) -> BarangayShapes:
        """The barangays of every city or municipality within reach of these points (and, for a
        point beyond every one, the nearest city or municipality, so it is still measured)."""
        towns = self.places["municipalities"]
        picked: set[int] = set()
        for lng, lat in zip(lngs, lats, strict=True):
            near = [
                k
                for k, t in enumerate(towns)
                if t["bbox"][0] - REACH <= lng <= t["bbox"][2] + REACH
                and t["bbox"][1] - REACH <= lat <= t["bbox"][3] + REACH
            ]
            if not near:
                centers = np.array([t["center"] for t in towns])
                near = [int(np.argmin(((centers - [lng, lat]) ** 2).sum(axis=1)))]
            picked.update(near)
        codes = self._barangay_codes()
        shapes, barangays, town_codes = [], [], []
        for k in sorted(picked):
            outline = self._outline(k)
            if outline is None:
                continue
            parts = outline.get("barangays") or []
            for part in parts:
                shapes.append(_shape(part["polygons"]))
                barangays.append(codes[part["barangay"]]["psgc"])
                town_codes.append(towns[k]["psgc"])
            if not parts:  # no barangay detail: the city's or municipality's own outline
                shapes.append(_shape(outline["polygons"]))
                barangays.append("")
                town_codes.append(towns[k]["psgc"])
        return BarangayShapes(
            shapes=np.array(shapes, dtype=object),
            barangay=np.array(barangays, dtype=object),
            town=np.array(town_codes, dtype=object),
        )


def _shape(polygons: list) -> shapely.MultiPolygon:
    """An outline as the map stores it: polygons, each a list of rings (outer first, then holes)."""
    return shapely.MultiPolygon([(rings[0], rings[1:]) for rings in polygons])


@cache
def map_manifest() -> dict:
    return json.loads(read_data(data_source(), "manifest.json"))


_reference: Reference | None = None


def reference(db: Supabase) -> Reference:
    """Loaded once, on the first run (a few seconds)."""
    global _reference
    if _reference is None:
        bundle = json.loads(db.download("reference", "places.json"))
        psgc = Psgc(names=bundle["names"], levels=bundle["levels"])
        names = PlaceNames.from_psgc(psgc)
        places = json.loads(read_data(data_source(), "places.json"))
        _reference = Reference(names, psgc, LabelCheck(names, bundle["geographic"]), places)
    return _reference
