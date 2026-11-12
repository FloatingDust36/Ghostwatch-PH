"""The polite DPWH client (ADR 0003, ADR 0038): its pace, and stopping at a challenge. DPWH is
stood in by a mock transport; no test ever asks the real DPWH."""

import json

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from ghostwatch_api import internal
from ghostwatch_api.dpwh_api import USER_AGENT, Challenged, DpwhApi, Unanswered

PAGE = {
    "status": 200,
    "code": "SUCCESS",
    "data": {
        "data": [{"contractId": "19FO0182"}, {"contractId": "20HA0027"}],
        "pagination": {"page": 1, "limit": 2, "totalCount": 267929},
    },
}


class Clock:
    def __init__(self) -> None:
        self.now = 100.0
        self.slept: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(round(seconds, 3))
        self.now += seconds


def api(handler, clock: Clock | None = None) -> DpwhApi:
    clock = clock or Clock()
    client = httpx.Client(
        base_url="https://api.transparency.dpwh.gov.ph",
        headers={"User-Agent": USER_AGENT},
        transport=httpx.MockTransport(handler),
    )
    return DpwhApi(client, clock=clock, sleep=clock.sleep)


def answer(body, status=200, headers=None):
    content = body if isinstance(body, bytes) else json.dumps(body).encode()
    return lambda request: httpx.Response(status, content=content, headers=headers or {})


def test_a_page_comes_back_with_what_the_trail_logs():
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=PAGE)

    got = api(handler).page(3, 2)
    assert seen[0].url.params["page"] == "3" and seen[0].url.params["limit"] == "2"
    assert "GhostWatchPH" in seen[0].headers["User-Agent"]  # an honest name
    assert got.status == 200 and len(got.sha256) == 64 and got.size == len(got.body)
    assert [p["contractId"] for p in got.data()["data"]] == ["19FO0182", "20HA0027"]


def test_requests_are_at_least_two_seconds_apart():
    clock = Clock()
    dpwh = api(answer(PAGE), clock)
    dpwh.page(1, 2)
    clock.now += 0.5  # the next request comes half a second later
    dpwh.page(2, 2)
    assert clock.slept == [1.5]


@pytest.mark.parametrize(
    "respond",
    [
        answer(b"<!DOCTYPE html><title>Just a moment...</title>", 403),
        answer(b"<html>challenge</html>", 200),
        answer(PAGE, 200, {"cf-mitigated": "challenge"}),
        answer(b"", 429),
        answer(b"", 302, {"location": "https://example.com"}),
    ],
)
def test_a_challenge_or_refusal_stops_without_working_around_it(respond):
    calls = []

    def handler(request):
        calls.append(request)
        return respond(request)

    with pytest.raises(Challenged):
        api(handler).page(1, 2)
    assert len(calls) == 1  # never retried


def test_dpwh_errors_and_odd_answers_are_unanswered_not_challenges():
    cors = {"status": 200, "data": {"success": False, "code": "INTERNAL_ERROR",
                                    "message": "Not allowed by CORS"}}  # fmt: skip
    for respond in (answer(b"", 503), answer(b"not json"), answer(cors)):
        with pytest.raises(Unanswered):
            api(respond).page(1, 2)


class Recorded:
    """The database, as a stand-in: the probes the route records."""

    def __init__(self) -> None:
        self.calls: list[tuple[str, dict]] = []

    def rpc(self, name: str, args: dict) -> None:
        self.calls.append((name, args))


def test_the_probe_needs_the_secret_and_records_each_try(monkeypatch):
    db = Recorded()
    responses = iter([answer(PAGE), answer(b"<html>Just a moment...</html>", 403)])
    app = FastAPI()
    internal.add_internal_routes(app, db, dpwh=lambda: api(next(responses)))
    client = TestClient(app)

    monkeypatch.setattr(internal, "scheduler_secret", lambda: None)
    assert client.post("/internal/dpwh/probe").status_code == 404  # no secret set: no route

    monkeypatch.setattr(internal, "scheduler_secret", lambda: "s3cret")
    assert client.post("/internal/dpwh/probe").status_code == 401
    wrong = {"X-GhostWatch-Secret": "nope"}
    assert client.post("/internal/dpwh/probe", headers=wrong).status_code == 401
    assert db.calls == []  # refused calls ask DPWH nothing and record nothing

    secret = {"X-GhostWatch-Secret": "s3cret"}
    ok = client.post("/internal/dpwh/probe?limit=100", headers=secret).json()
    assert ok["answered"] is True and ok["projects"] == 2 and ok["total"] == 267929
    refused = client.post("/internal/dpwh/probe?limit=100", headers=secret).json()
    assert refused == {
        "answered": False, "challenged": True, "reason": "DPWH asked for a browser check (403).",
    }  # fmt: skip
    assert [(args["p_answered"], args["p_challenged"], args["p_page_size"]) for _, args in db.calls] == [
        (True, False, 100), (False, True, 100),
    ]  # fmt: skip
