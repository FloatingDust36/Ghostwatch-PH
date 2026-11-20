"""The satellite check (ADR 0051): a run's step for a project with a site on the map.

Two Sentinel-2 pictures of the site, about 2 km across: the clearest from before the project
started, and the clearest from after it was completed (or the latest, while it is ongoing). They
come from Microsoft's Planetary Computer (open: no account, no key), asked politely with an honest
name. A free vision model compares them and says, in plain words, whether a change at the center
could be the project being built: visible, not visible, or unclear. No pixel arithmetic: the
model looks. Like the AI's review of the record, it is a draft until an administrator marks it as
holding up; only then does it go on the public card, with both pictures.

Sentinel-2 sees about 10 m per pixel: a road, a dike, or a large building can show; a small
building or a repair usually can't, and the model is told so.
"""

import datetime as dt
import time
from dataclasses import dataclass
from typing import Any

import httpx
from ghostwatch_core.documents.ai import Chain

from ghostwatch_api.ghost import ACCUSING

STAC = "https://planetarycomputer.microsoft.com/api/stac/v1/search"
PICTURE = (
    "https://planetarycomputer.microsoft.com/api/data/v1/item/bbox/{w},{s},{e},{n}.png"
    "?collection=sentinel-2-l2a&item={item}&assets=visual&max_size=512"
)
USER_AGENT = (
    "GhostWatchPH/0.1 (student research project; satellite check of public works sites; "
    "+https://www.ghostwatchph.workers.dev)"
)
HALF = 0.009  # degrees around the site: about 2 km across
MOST_CLOUD = 30  # percent cloud over the whole Sentinel-2 tile
BEFORE_DAYS = 365  # how far before the start a "before" picture may be
AFTER_DAYS = 365  # how far after completion an "after" picture may be
PACE = 1.0  # seconds between requests to the Planetary Computer
# Free models that see pictures (hard rule 8: looked up 2026-11-21 from OpenRouter's model list),
# only those served by providers that don't train on what they're sent (OpenRouter refuses the
# others under our data policy: Nemotron's vision models among them).
VISION_CHAIN = (
    ("openrouter", "google/gemma-4-31b-it:free"),
    ("openrouter", "google/gemma-4-26b-a4b-it:free"),
    ("openrouter", "inclusionai/ling-3.2-flash:free"),
    ("openrouter", "dots-studio/dots-3-note-preview:free"),
)
CREDIT = "Contains modified Copernicus Sentinel data, via Microsoft's Planetary Computer"

INSTRUCTIONS = """You compare two satellite pictures of the same place for GhostWatch PH, a \
public map of the Philippines' public works projects. Both are Sentinel-2 true-color pictures, \
about 2 km across at 10 m per pixel, centered on a project's site. Say only what the pictures \
show. A road, a dike, a bridge, or a large building can show at this size; a small building, a \
repair, or work under trees usually can't; clouds, haze, or shadows make a picture unclear. Never \
say or hint that anyone did wrong.

Answer with JSON only: {"change": "visible" | "not_visible" | "unclear", "what": "one or two \
plain sentences about what changed at the center, or why it can't be told"}"""


class NoPictures(RuntimeError):
    """No clear enough picture for one of the two times."""


@dataclass
class Picture:
    item: str
    date: str
    cloud: float
    url: str


class Sky:
    """The Planetary Computer, asked politely: one request a second, an honest name."""

    def __init__(self, client: httpx.Client | None = None) -> None:
        self.client = client or httpx.Client(headers={"User-Agent": USER_AGENT}, timeout=60)
        self.last = 0.0

    def _wait(self) -> None:
        pause = self.last + PACE - time.monotonic()
        if pause > 0:
            time.sleep(pause)
        self.last = time.monotonic()

    def clearest(self, lng: float, lat: float, start: dt.date, end: dt.date) -> Picture:
        self._wait()
        response = self.client.post(
            STAC,
            json={
                "collections": ["sentinel-2-l2a"],
                "intersects": {"type": "Point", "coordinates": [lng, lat]},
                "datetime": f"{start.isoformat()}/{end.isoformat()}",
                "query": {"eo:cloud_cover": {"lt": MOST_CLOUD}},
                "sortby": [{"field": "eo:cloud_cover", "direction": "asc"}],
                "limit": 1,
            },
        )
        response.raise_for_status()
        found = response.json().get("features") or []
        if not found:
            raise NoPictures(f"No clear picture between {start} and {end}.")
        item = found[0]
        url = PICTURE.format(
            w=lng - HALF, s=lat - HALF, e=lng + HALF, n=lat + HALF, item=item["id"]
        )
        return Picture(
            item=item["id"],
            date=item["properties"]["datetime"][:10],
            cloud=round(float(item["properties"].get("eo:cloud_cover", 0)), 1),
            url=url,
        )

    def png(self, picture: Picture) -> bytes:
        self._wait()
        response = self.client.get(picture.url)
        response.raise_for_status()
        if not response.headers.get("content-type", "").startswith("image/png"):
            raise NoPictures("The picture didn't come back as a picture.")
        return response.content


def _date(value: Any) -> dt.date | None:
    try:
        return dt.date.fromisoformat(str(value)[:10]) if value else None
    except ValueError:
        return None


def site_of(record: dict) -> tuple[float, float] | None:
    for site in record.get("sites") or []:
        lng, lat = site.get("longitude"), site.get("latitude")
        if (
            isinstance(lng, int | float)
            and isinstance(lat, int | float)
            and site.get("water_m") is None
        ):
            return float(lng), float(lat)
    return None


def windows(
    record: dict, today: dt.date
) -> tuple[tuple[dt.date, dt.date], tuple[dt.date, dt.date]]:
    """When the "before" and "after" pictures may be from."""
    start = _date(record.get("start_date")) or _date(record.get("contract_effectivity_date"))
    if start is None:
        raise NoPictures("The record has no start date.")
    before = (start - dt.timedelta(days=BEFORE_DAYS), start - dt.timedelta(days=1))
    done = _date(record.get("completion_date"))
    if done and done <= today:
        after = (done, min(today, done + dt.timedelta(days=AFTER_DAYS)))
    else:
        after = (max(start, today - dt.timedelta(days=180)), today)
    return before, after


def check(sky: Sky, chain: Chain, record: dict, today: dt.date | None = None) -> dict:
    """The two pictures and what a vision model sees, or why there is nothing to compare."""
    today = today or dt.date.today()
    site = site_of(record)
    if site is None:
        raise NoPictures("The project has no site on land with coordinates.")
    lng, lat = site
    (b0, b1), (a0, a1) = windows(record, today)
    if a1 < a0:
        raise NoPictures("There is no time after the start to look at yet.")
    before = sky.clearest(lng, lat, b0, b1)
    after = sky.clearest(lng, lat, a0, a1)
    pictures = [sky.png(before), sky.png(after)]
    done = record.get("completion_date")
    text = (
        f"The project: {record.get('description', '')} ({record.get('category', '')}), status "
        f"{record.get('status', '')}. The first picture is from {before.date}, before work started "
        f"on {record.get('start_date')}. The second is from {after.date}, "
        + (f"after completion on {done}." if done else "while the project is ongoing.")
    )
    answer, model = chain.look(INSTRUCTIONS, text, pictures)
    change = answer.get("change")
    what = str(answer.get("what") or "").strip()[:500]
    if change not in ("visible", "not_visible", "unclear") or not what or ACCUSING.search(what):
        change, what = "unclear", "The model's answer couldn't be used."
    return {
        "key": "sat:1",
        "change": change,
        "what": what,
        "model": model,
        "site": {"lng": lng, "lat": lat},
        "before": before.__dict__,
        "after": after.__dict__,
        "credit": f"{CREDIT} ({before.date[:4]}, {after.date[:4]})",
    }
