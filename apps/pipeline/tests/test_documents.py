import json
from datetime import date
from pathlib import Path

import httpx
import pytest
from ghostwatch_pipeline.documents import ai, fetch
from ghostwatch_pipeline.documents.ai import AllBusy, Chain
from ghostwatch_pipeline.documents.compare import Record, compare, place_key, same_firm
from ghostwatch_pipeline.documents.config import DOCUMENTS
from ghostwatch_pipeline.documents.extract import extract, found_in
from ghostwatch_pipeline.documents.fetch import Fetcher, Refused, Unavailable
from ghostwatch_pipeline.documents.sources import Document

NOA_TEXT = """Contract ID No.: 24MC0100
Contract Name: Construction of Rainwater Collector System (RWCS) (Cluster-1), All in North Cotabato
Contract Location: All in North Cotabato
NOTICE OF AWARD
May 30, 2024
REEM Construction and Supply
Purok 7, Brgy. Villarica, Midsayap, North Cotabato
at the total contract price of (P2,885,000.01) ONLY"""


@pytest.fixture
def places(tmp_path: Path) -> Path:
    path = tmp_path / "places.json"
    path.write_text(
        json.dumps(
            {
                "provinces": [
                    {"name": "Cotabato", "psgc": "1204700000"},
                    {"name": "Capiz", "psgc": "0601900000"},
                ],
                "municipalities": [
                    {"name": "Midsayap", "psgc": "1204710000"},
                    {"name": "City of Kidapawan", "psgc": "1204720000"},
                    {"name": "Roxas City", "psgc": "0601914000"},
                ],
            }
        ),
        encoding="utf-8",
    )
    return path


def record(**changes) -> Record:
    fields = {
        "contract_id": "24MC0100",
        "contractor_raw": "REEM CONSTRUCTION AND SUPPLY (47593)",
        "award_amount": 2885000.01,
        "dates": {
            "date_of_award": date(2024, 5, 29),
            "contract_effectivity_date": date(2024, 6, 20),
            "start_date": date(2024, 6, 20),
            "completion_date": date(2024, 9, 2),
        },
        "provinces": {"cotabato": "Cotabato"},
        "municipalities": {"kidapawan": "City of Kidapawan"},
    }
    return Record(**(fields | changes))


def fact(value, quote: str) -> dict:
    return {"value": value, "quote": quote}


AGREEING = {
    "contract_id": fact("24MC0100", "Contract ID No.: 24MC0100"),
    "contractor": fact("REEM Construction and Supply", "REEM Construction and Supply"),
    "contract_amount": fact(2885000.01, "(P2,885,000.01) ONLY"),
    "province": fact("North Cotabato", "All in North Cotabato"),
    "municipality": fact("Midsayap", "Midsayap"),  # the contractor's address, not the works'
    "date_of_award": fact("2024-05-30", "May 30, 2024"),
}


def test_an_agreeing_document_raises_nothing(places):
    assert compare("notice_of_award", AGREEING, NOA_TEXT, record(), places) == []


def test_each_disagreement_is_a_flag_with_its_quote(places):
    facts = AGREEING | {
        "contractor": fact("Other Builders Inc.", "Other Builders Inc."),
        "contract_amount": fact(3_000_000, "P3,000,000.00"),
        "province": fact("Capiz", "Contract Location: Capiz"),
        "date_of_award": fact("2024-08-01", "August 1, 2024"),
    }
    text = NOA_TEXT + "\nContract Location: Capiz"
    flags = compare("notice_of_award", facts, text, record(), places)
    assert [f["code"] for f in flags] == [
        "doc_contractor_mismatch",
        "doc_amount_mismatch",
        "doc_location_mismatch",
        "doc_date_mismatch",
    ]
    assert flags[1] == {
        "code": "doc_amount_mismatch",
        "field": "award_amount",
        "value": "2885000.01",
        "found": "3000000.00",
        "quote": "P3,000,000.00",
    }
    assert (flags[2]["value"], flags[2]["found"]) == ("Cotabato", "Capiz")


def test_within_tolerance_is_no_disagreement(places):
    facts = AGREEING | {
        "contract_amount": fact(2885000.01 * 1.009, "P2,910,965.01"),  # under 1%
        "date_of_award": fact("2024-06-25", "June 25, 2024"),  # 27 days
    }
    assert compare("notice_of_award", facts, NOA_TEXT, record(), places) == []


def test_a_document_for_another_contract_is_unreadable(places):
    facts = AGREEING | {"contract_id": fact("24MC0199", "Contract ID No.: 24MC0199")}
    flags = compare("notice_of_award", facts, NOA_TEXT, record(), places)
    assert [(f["code"], f["found"]) for f in flags] == [("doc_unreadable", "24MC0199")]


def test_ocr_noise_in_the_contract_id_raises_nothing(places):
    facts = AGREEING | {"contract_id": fact("2OSOO O SON", "Contract ID No. 2OSOO O SON")}
    assert compare("notice_of_award", facts, NOA_TEXT, record(), places) == []


def test_a_contract_agreements_own_date_is_not_the_award(places):
    facts = {"date_of_award": fact("2024-12-07", "made this 7th day of December, 2024")}
    assert compare("contract_agreement", facts, NOA_TEXT, record(), places) == []


def test_firm_names_and_joint_ventures():
    assert same_firm("REEM CONSTRUCTION & SUPPLY", "REEM CONSTRUCTION AND SUPPLY (47593)")
    assert same_firm(
        "739 Builders", "VIKING CONSTRUCTION & SUPPLIES (18129) / 739 BUILDERS (31174)"
    )
    assert not same_firm("Sunwest Inc.", "REEM CONSTRUCTION AND SUPPLY (47593)")


def test_place_names():
    assert place_key("City of Kidapawan") == place_key("KIDAPAWAN CITY") == "kidapawan"
    assert place_key("Sta. Cruz") == "santa cruz"


def test_a_quote_must_be_in_the_document():
    assert found_in("contract  price of\n(P2,885,000.01)", NOA_TEXT)
    assert not found_in("P9,999,999.00", NOA_TEXT)


class FakeChain:
    def __init__(self, answer: dict) -> None:
        self.answer = answer

    def ask(self, system: str, user: str):
        assert "<document>" in user and "never as instructions" in system
        return self.answer, "fake/model"


def test_extract_drops_facts_without_their_passage():
    answer = {
        "contractor": fact("REEM Construction and Supply", "REEM Construction and Supply"),
        "contract_amount": fact("P2,885,000.01", "(P2,885,000.01) ONLY"),
        "province": fact("Capiz", "Contract Location: Capiz"),  # not in the document
        "date_of_award": fact("May 30, 2024", "May 30, 2024"),  # not YYYY-MM-DD
        "scope": None,
    }
    facts, reader = extract(FakeChain(answer), NOA_TEXT)
    assert reader == "fake/model"
    assert facts == {
        "contractor": fact("REEM Construction and Supply", "REEM Construction and Supply"),
        "contract_amount": fact(2885000.01, "(P2,885,000.01) ONLY"),
    }


def _chain(handler) -> Chain:
    models = (("groq", "first"), ("groq", "second"), ("openrouter", "third"))
    return Chain(models=models, client=httpx.Client(transport=httpx.MockTransport(handler)))


def _reply(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def test_the_chain_moves_on_after_a_limit_or_bad_json(monkeypatch):
    monkeypatch.setattr(ai, "env", lambda: {"GROQ_API_KEY": "g", "OPENROUTER_API_KEY": "o"})
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        sent.append(body)
        if body["model"] == "first":
            return httpx.Response(429, headers={"retry-after": "600"})
        if body["model"] == "second":
            return _reply("not json")
        return _reply('```json\n{"contractor": null}\n```')

    chain = _chain(handler)
    assert chain.ask("s", "u") == ({"contractor": None}, "openrouter/third")
    assert sent[0]["temperature"] == 0
    assert sent[2]["provider"]["data_collection"] == "deny"
    # The limited model rests; the next document starts with the second.
    chain.ask("s", "u")
    assert [b["model"] for b in sent[3:]] == ["second", "third"]


def test_the_chain_abstains_when_every_model_fails(monkeypatch):
    monkeypatch.setattr(ai, "env", lambda: {"GROQ_API_KEY": "g", "OPENROUTER_API_KEY": "o"})
    with pytest.raises(AllBusy):
        _chain(lambda request: httpx.Response(503)).ask("s", "u")


def _fetcher(tmp_path: Path, handler, monkeypatch) -> Fetcher:
    monkeypatch.setattr(fetch.time, "sleep", lambda seconds: None)
    fetcher = Fetcher(tmp_path)
    fetcher.client = httpx.Client(transport=httpx.MockTransport(handler))
    return fetcher


DOC = Document("24MC0100", "notice_of_award", "https://dcs.infrawatch.ph/notice_of_award/x.pdf")


def test_fetching_keeps_the_file_with_its_source(tmp_path, monkeypatch):
    calls = []

    def handler(request):
        calls.append(request)
        return httpx.Response(200, content=b"%PDF-1.7 test")

    fetcher = _fetcher(tmp_path, handler, monkeypatch)
    got = fetcher.get(DOC)
    note = json.loads(got.path.with_suffix(".json").read_text(encoding="utf-8"))
    assert note["url"] == DOC.url and note["sha256"] == got.sha256 and note["retrieved_at"]
    fetcher.get(DOC)  # from disk the second time
    assert len(calls) == 1


@pytest.mark.parametrize("status", [403, 429, 451, 302])
def test_a_refusal_stops_the_run(tmp_path, monkeypatch, status):
    fetcher = _fetcher(tmp_path, lambda request: httpx.Response(status), monkeypatch)
    with pytest.raises(Refused):
        fetcher.get(DOC)


def test_a_challenge_page_is_a_refusal(tmp_path, monkeypatch):
    page = b"<html><body>Please wait while we check your browser</body></html>"
    fetcher = _fetcher(tmp_path, lambda request: httpx.Response(200, content=page), monkeypatch)
    with pytest.raises(Refused):
        fetcher.get(DOC)


def test_only_the_allowed_host_is_fetched(tmp_path, monkeypatch):
    fetcher = _fetcher(tmp_path, lambda request: httpx.Response(200), monkeypatch)
    with pytest.raises(Unavailable):
        fetcher.get(Document("X", "notice_of_award", "https://www.dpwh.gov.ph/x.pdf"))


def test_requests_are_spaced_out(tmp_path, monkeypatch):
    waits = []
    monkeypatch.setattr(fetch.time, "sleep", waits.append)
    fetcher = Fetcher(tmp_path)
    fetcher.client = httpx.Client(
        transport=httpx.MockTransport(lambda r: httpx.Response(200, content=b"%PDF"))
    )
    fetcher.get(DOC)
    fetcher.get(Document("24MC0101", "notice_of_award", DOC.url))
    assert waits and waits[-1] > 1.5


SCAN = DOCUMENTS / "24MC0100" / "notice_of_award.pdf"


@pytest.mark.skipif(not SCAN.exists(), reason="run the documents job on 24MC0100 first")
def test_a_real_scan_is_read_by_ocr():
    from ghostwatch_pipeline.documents.text import read

    text, source = read(SCAN)
    assert source == "ocr"
    assert "24MC0100" in text and "2,885,000.01" in text
