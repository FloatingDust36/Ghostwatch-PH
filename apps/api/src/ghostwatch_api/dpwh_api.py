"""Asking DPWH's Transparency API politely (hard rule 1, ADR 0003, ADR 0038): an honest name, at
most one request every 2 seconds, and a full stop at anything that looks like Cloudflare's
challenge or a refusal. Nothing here tries to get past a check; when DPWH challenges, the caller
stops and says so.

Every answer comes back with what the trail logs: the address, the status, how long it took, its
size, its SHA-256, and when it was received.
"""

import hashlib
import json
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx

BASE = "https://api.transparency.dpwh.gov.ph"
USER_AGENT = (
    "GhostWatchPH/0.1 (student research project; reads public DPWH project records; "
    "+https://www.ghostwatchph.workers.dev)"
)
MIN_INTERVAL = 2.0  # seconds between requests
TIMEOUT = 45.0


class Challenged(RuntimeError):
    """DPWH asked for a browser check, or refused: stop, and never work around it."""


class Unanswered(RuntimeError):
    """No usable answer this time (the network, DPWH's own error, not JSON): try again later."""


@dataclass(frozen=True)
class Answer:
    url: str
    status: int
    seconds: float
    size: int
    sha256: str
    received_at: str
    body: bytes

    def data(self) -> Any:
        """The `data` inside DPWH's `{"status", "code", "data"}` envelope."""
        return json.loads(self.body)["data"]


def _looks_challenged(response: httpx.Response) -> bool:
    if response.status_code in (401, 403, 429, 451) or 300 <= response.status_code < 400:
        return True
    if response.headers.get("cf-mitigated", "").lower() == "challenge":
        return True
    start = response.content[:2000].lower()
    return b"<html" in start or b"<!doctype html" in start


class DpwhApi:
    def __init__(
        self,
        client: httpx.Client | None = None,
        clock: Callable[[], float] = time.monotonic,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        self.client = client or httpx.Client(
            base_url=BASE,
            headers={"User-Agent": USER_AGENT, "Accept": "application/json"},
            timeout=TIMEOUT,
            follow_redirects=False,
        )
        self.clock, self.sleep = clock, sleep
        self.last: float | None = None

    def _wait(self) -> None:
        if self.last is not None:
            pause = self.last + MIN_INTERVAL - self.clock()
            if pause > 0:
                self.sleep(pause)
        self.last = self.clock()

    def get(self, path: str, params: dict[str, Any] | None = None) -> Answer:
        self._wait()
        started = self.clock()
        try:
            response = self.client.get(path, params=params)
        except httpx.TransportError as error:
            raise Unanswered(f"DPWH couldn’t be reached ({type(error).__name__}).") from error
        seconds = round(self.clock() - started, 3)
        url = str(response.request.url)
        if _looks_challenged(response):
            raise Challenged(f"DPWH asked for a browser check ({response.status_code}).")
        if response.status_code >= 400:
            raise Unanswered(f"DPWH answered {response.status_code}.")
        try:
            envelope = json.loads(response.content)
        except ValueError as error:
            raise Unanswered("DPWH’s answer wasn’t JSON.") from error
        if not isinstance(envelope, dict) or envelope.get("code") != "SUCCESS":
            inner = envelope.get("data") if isinstance(envelope, dict) else None
            message = inner.get("message") if isinstance(inner, dict) else None
            raise Unanswered(f"DPWH answered without data ({message or 'no reason given'}).")
        body = response.content
        return Answer(
            url=url,
            status=response.status_code,
            seconds=seconds,
            size=len(body),
            sha256=hashlib.sha256(body).hexdigest(),
            received_at=datetime.now(UTC).isoformat(timespec="milliseconds"),
            body=body,
        )

    def page(self, number: int, limit: int) -> Answer:
        """One page of the project list: `data.data` (summaries) and `data.pagination`."""
        return self.get("/projects", {"page": number, "limit": limit})

    def project(self, contract_id: str) -> Answer:
        """One project's full record."""
        return self.get(f"/projects/{contract_id}")
