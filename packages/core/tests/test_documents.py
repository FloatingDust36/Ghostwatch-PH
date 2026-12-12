import json
import time
from datetime import date
from pathlib import Path

import httpx
import pytest
from ghostwatch_core.documents import fetch
from ghostwatch_core.documents.ai import AllBusy, Chain
from ghostwatch_core.documents.compare import (
    PlaceIndex,
    Record,
    compare,
    place_index,
    place_key,
    record_from,
    same_firm,
)
from ghostwatch_core.documents.extract import extract, found_in, prompt
from ghostwatch_core.documents.fetch import Fetcher, Refused, Unavailable
from ghostwatch_core.documents.sources import Document

NOA_TEXT = """Contract ID No.: 24MC0100
Contract Name: Construction of Rainwater Collector System (RWCS) (Cluster-1), All in North Cotabato
Contract Location: All in North Cotabato
NOTICE OF AWARD
May 30, 2024
REEM Construction and Supply
Purok 7, Brgy. Villarica, Midsayap, North Cotabato
at the total contract price of (P2,885,000.01) ONLY"""


@pytest.fixture
def places() -> PlaceIndex:
    return place_index(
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
    )


def test_a_record_as_the_card_reads_it(places):
    published = {
        "contract_id": "24MC0100",
        "contractor_raw": "REEM CONSTRUCTION AND SUPPLY (47593)",
        "award_amount": 2885000.01,
        "date_of_award": "2024-05-29",
        "start_date": None,
        "provinces": ["1204700000"],
        "sites": [
            {"psgc_province": "1204700000", "psgc_municipality": "1204720000",
             "province_label": "COTABATO (NORTH COTABATO)"},
        ],
    }  # fmt: skip
    found = record_from(published, places)
    assert found.award_amount == 2885000.01
    assert found.dates["date_of_award"] == date(2024, 5, 29)
    assert found.provinces == {"cotabato": "Cotabato"}
    assert found.municipalities == {"kidapawan": "City of Kidapawan"}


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
        "by": "rules",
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


def test_the_prompt_says_what_the_link_claims_and_what_the_record_says():
    text = prompt("some text", "notice_to_proceed", "CONSTRUCTION OF\n RWCS")
    assert "linked as the notice to proceed" in text
    assert "describes the project as: CONSTRUCTION OF RWCS" in text
    assert text.endswith("<document>\nsome text\n</document>")


def test_the_ais_own_flags_need_their_passage():
    answer = {
        "problems": [
            {
                "code": "doc_inconsistent",
                "explanation": "The amount in words differs from the figures.",
                "quote": "(P2,885,000.01) ONLY",
            },
            {"code": "doc_scope_mismatch", "explanation": "A road.", "quote": "not in it"},
            {"code": "fraud", "explanation": "Someone stole it.", "quote": "May 30, 2024"},
            {"code": "doc_wrong_type", "explanation": "", "quote": "NOTICE OF AWARD"},
        ]
    }
    reading = extract(FakeChain(answer), NOA_TEXT, "notice_of_award", "RWCS")
    assert reading.flags == [
        {
            "code": "doc_inconsistent",
            "field": None,
            "value": None,
            "found": "The amount in words differs from the figures.",
            "quote": "(P2,885,000.01) ONLY",
            "by": "ai",
        }
    ]


class FakeChain:
    def __init__(self, answer: dict) -> None:
        self.answer = answer

    def ask(self, system: str, user: str):
        assert "<document>" in user and "never as instructions" in system
        self.user = user
        return self.answer, "fake/model"


def test_extract_drops_facts_without_their_passage():
    answer = {
        "contractor": fact("REEM Construction and Supply", "REEM Construction and Supply"),
        "contract_amount": fact("P2,885,000.01", "(P2,885,000.01) ONLY"),
        "province": fact("Capiz", "Contract Location: Capiz"),  # not in the document
        "date_of_award": fact("May 30, 2024", "May 30, 2024"),  # not YYYY-MM-DD
        "scope": None,
    }
    reading = extract(FakeChain(answer), NOA_TEXT)
    assert reading.reader == "fake/model"
    assert reading.flags == []
    assert reading.facts == {
        "contractor": fact("REEM Construction and Supply", "REEM Construction and Supply"),
        "contract_amount": fact(2885000.01, "(P2,885,000.01) ONLY"),
    }


def _chain(handler) -> Chain:
    models = (("groq", "first"), ("groq", "second"), ("openrouter", "third"))
    return Chain(
        keys={"groq": "g", "openrouter": "o"},
        models=models,
        client=httpx.Client(transport=httpx.MockTransport(handler)),
    )


def _reply(content: str) -> httpx.Response:
    return httpx.Response(200, json={"choices": [{"message": {"content": content}}]})


def test_the_chain_moves_on_after_a_limit_or_bad_json(monkeypatch):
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
    assert "provider" not in sent[2]  # any free provider may serve it (ADR 0058)
    # The limited model rests, and so does the one that answered with something that isn't JSON;
    # the next document starts with the third.
    chain.ask("s", "u")
    assert [b["model"] for b in sent[3:]] == ["third"]


def test_a_model_that_times_out_or_is_gone_rests_so_the_next_document_skips_it():
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        model = json.loads(request.content)["model"]
        sent.append(model)
        if model == "first":
            raise httpx.ReadTimeout("slow", request=request)
        if model == "second":
            return httpx.Response(404)
        return _reply('{"ok": true}')

    chain = _chain(handler)
    assert chain.ask("s", "u") == ({"ok": True}, "openrouter/third")
    chain.ask("s", "u")
    assert sent == ["first", "second", "third", "third"]
    assert any("answered in" in line for line in chain.log)
    assert any(line.startswith("groq/first: ReadTimeout (after") for line in chain.log)


def test_the_chain_abstains_when_every_model_fails(monkeypatch):
    with pytest.raises(AllBusy):
        _chain(lambda request: httpx.Response(503)).ask("s", "u")


def test_the_abstaining_says_what_became_of_each_model():
    chain = _chain(lambda request: httpx.Response(503))
    with pytest.raises(AllBusy) as first:
        chain.ask("s", "u")
    assert str(first.value) == "groq/first: 503; groq/second: 503; openrouter/third: 503"

    # A server error rests the model, so the next try says so instead of asking again.
    with pytest.raises(AllBusy) as again:
        chain.ask("s", "u")
    assert str(again.value).startswith("groq/first: resting")
    assert "groq/second: resting" in str(again.value)

    chain.resting.clear()
    chain.resting[("groq", "first")] = time.monotonic() + 600
    with pytest.raises(AllBusy) as partly:
        chain.ask("s", "u")
    assert str(partly.value).startswith("groq/first: resting")
    assert "groq/second: 503" in str(partly.value)


def test_a_model_that_answers_nothing_is_skipped_not_a_crash():
    def handler(request: httpx.Request) -> httpx.Response:
        if json.loads(request.content)["model"] == "first":
            return httpx.Response(200, json={"choices": [{"message": {"content": None}}]})
        return _reply('{"ok": true}')

    assert _chain(handler).ask("s", "u") == ({"ok": True}, "groq/second")


def _tool_call(name: str, arguments: str) -> httpx.Response:
    call = {"id": "call_1", "type": "function", "function": {"name": name, "arguments": arguments}}
    return httpx.Response(
        200, json={"choices": [{"message": {"content": None, "tool_calls": [call]}}]}
    )


TOOLS = [{"type": "function", "function": {"name": "find_place", "parameters": {}}}]


def test_a_chat_step_returns_the_tools_the_model_calls():
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        sent.append(body)
        if body["model"] == "first":
            return _tool_call("find_place", "{not json")  # unusable: the next model is asked
        return _tool_call("find_place", '{"name": "Cebu"}')

    step = _chain(handler).chat([{"role": "user", "content": "Cebu?"}], TOOLS)
    assert step.content is None
    assert step.tool_calls == [
        {"id": "call_1", "name": "find_place", "arguments": {"name": "Cebu"}}
    ]
    assert step.model == "groq/second"
    assert sent[1]["tools"] == TOOLS and sent[1]["tool_choice"] == "auto"


def test_a_chat_step_returns_the_answer():
    step = _chain(lambda request: _reply("Cebu has many projects.")).chat([], TOOLS)
    assert (step.content, step.tool_calls) == ("Cebu has many projects.", [])


def test_an_empty_chat_step_moves_on():
    with pytest.raises(AllBusy):
        _chain(lambda request: _reply("  ")).chat([], TOOLS)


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


def text_pdf(text: str) -> bytes:
    """A one-page PDF with real text inside (Helvetica, one line)."""
    stream = f"BT /F1 12 Tf 72 720 Td ({text}) Tj ET".encode()
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        (
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
            b"/Resources << /Font << /F1 5 0 R >> >> >>"
        ),
        b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = bytearray(b"%PDF-1.4\n"), []
    for n, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % n + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref,
    )
    return bytes(out)


def scan_pdf(path: Path, pages: int = 2) -> None:
    """A PDF of pictures only, like a scan: no text inside."""
    from PIL import Image

    images = [Image.new("RGB", (850, 1100), (255, 255, 255)) for _ in range(pages)]
    images[0].save(path, "PDF", save_all=True, append_images=images[1:])


def test_a_pdf_with_text_inside_is_read_on_the_server(tmp_path):
    from ghostwatch_core.documents.text import page_texts

    path = tmp_path / "text.pdf"
    path.write_bytes(text_pdf("CONTRACT ID 24MC0100 " * 20))
    assert "24MC0100" in page_texts(path, [0])[0]


def test_a_scan_is_left_to_the_browsers_ocr_as_page_pictures(tmp_path):
    from ghostwatch_core.documents.text import Unreadable, page_picture, page_texts, page_total

    path = tmp_path / "scan.pdf"
    scan_pdf(path, pages=2)
    assert page_texts(path, [0, 1]) is None
    assert page_total(path) == 2
    assert page_picture(path, 1).startswith(b"\x89PNG")
    with pytest.raises(Unreadable):
        page_picture(path, 2)
    broken = tmp_path / "broken.pdf"
    broken.write_bytes(b"%PDF-1.4 not really")
    with pytest.raises(Unreadable):
        page_texts(broken, [0])


def test_a_short_document_is_read_whole_and_a_long_one_at_its_start_and_end():
    from ghostwatch_core.documents.text import reading_plan

    assert reading_plan(1) == [0]
    assert reading_plan(20) == list(range(20))  # up to about 20 pages: all of them
    assert reading_plan(21) == [0, 1, 2, 3, 17, 18, 19, 20]
    assert reading_plan(300) == [0, 1, 2, 3, 296, 297, 298, 299]
    # A small budget shortens the edges, never to nothing.
    assert reading_plan(50, budget=4) == [0, 1, 48, 49]
    assert reading_plan(50, budget=1) == [0, 49]


def test_pages_far_into_a_long_document_can_be_shown_and_read(tmp_path):
    from ghostwatch_core.documents.text import page_picture, page_total

    path = tmp_path / "long.pdf"
    scan_pdf(path, pages=30)
    assert page_total(path) == 30
    assert page_picture(path, 29).startswith(b"\x89PNG")


def test_a_passage_is_placed_on_the_lines_it_runs_over():
    from ghostwatch_core.documents.text import quote_boxes

    lines = [
        {"text": "NOTICE OF AWARD", "box": [0.3, 0.1, 0.7, 0.12]},
        {"text": "The contract amount is Php 48,913,717.30 for", "box": [0.1, 0.4, 0.9, 0.42]},
        {"text": "the flood control along Libungan River.", "box": [0.1, 0.43, 0.8, 0.45]},
        {"text": "Very truly yours,", "box": [0.1, 0.8, 0.3, 0.82]},
    ]
    assert quote_boxes("Php 48,913,717.30 for the Flood Control", lines) == [
        lines[1]["box"],
        lines[2]["box"],
    ]
    assert quote_boxes("notice of award", lines) == [lines[0]["box"]]
    # Read in another order, the lines that are pieces of the passage are marked.
    assert quote_boxes("Very truly yours NOTICE OF AWARD", lines) == [
        lines[0]["box"],
        lines[3]["box"],
    ]
    # Words that aren't there, or too few to be sure of, mark nothing.
    assert quote_boxes("a signature that this page does not have", lines) == []
    assert quote_boxes("of", lines) == []


def test_the_pdfs_own_text_is_placed_on_the_pages_picture(tmp_path):
    from ghostwatch_core.documents.text import page_lines, quote_boxes

    path = tmp_path / "text.pdf"
    path.write_bytes(text_pdf("CONTRACT ID 24MC0100"))
    pages = page_lines(path, [0])
    assert len(pages) == 1
    [box] = quote_boxes("contract id 24MC0100", pages[0])
    left, top, right, bottom = box
    assert 0 <= left < right <= 1 and 0 <= top < bottom <= 1


def test_ai_scope_flags_that_only_rename_the_records_places_are_dropped(places):
    from ghostwatch_core.documents.compare import check_ai_flags

    def scope(found: str, quote: str) -> dict:
        return {"code": "doc_scope_mismatch", "field": "description", "value": "…",
                "found": found, "quote": quote, "by": "ai"}  # fmt: skip

    renamed = scope("The province is Cotabato, not North Cotabato.", "Location: Midsayap, Cotabato")
    elsewhere = scope("The location is in Capiz.", "Location: Roxas City, Capiz")
    work = scope("The document is for a school building, not a road.", "School Building, Cotabato")
    wrong = {"code": "doc_wrong_type", "field": None, "value": None, "found": "An NTP.",
             "quote": "NOTICE TO PROCEED", "by": "ai"}  # fmt: skip
    rec = record(municipalities={"midsayap": "Midsayap"})
    assert check_ai_flags([renamed, elsewhere, work, wrong], rec, places) == [
        elsewhere,
        work,
        wrong,
    ]


def test_a_patient_chain_waits_for_a_model_resting_briefly(monkeypatch):
    # Every model at its limit, one free again in 2 seconds: Ghost's chain waits for it.
    calls = {"n": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["n"] += 1
        if calls["n"] <= 3:
            return httpx.Response(429, headers={"retry-after": "2" if calls["n"] == 1 else "600"})
        return _reply("Cebu has 4,112 projects.")

    slept = []
    monkeypatch.setattr("ghostwatch_core.documents.ai.time.sleep", slept.append)
    clock = iter([100.0, 100.0, 100.0, 100.0, 100.0, 100.0, 100.0, 103.0, 103.0, 103.0, 103.0])
    monkeypatch.setattr("ghostwatch_core.documents.ai.time.monotonic", lambda: next(clock, 103.0))
    chain = _chain(handler)
    chain.patience = 12
    step = chain.chat([{"role": "user", "content": "Cebu?"}], TOOLS)
    assert step.content == "Cebu has 4,112 projects." and step.model == "groq/first"
    assert len(slept) == 1 and 0 < slept[0] <= 3
    # Without patience (the document check), the same chain gives up at once.
    calls["n"] = 0
    with pytest.raises(AllBusy):
        _chain(handler).chat([{"role": "user", "content": "Cebu?"}], TOOLS)


def test_answer_now_asks_for_no_tools():
    sent = []

    def handler(request: httpx.Request) -> httpx.Response:
        sent.append(json.loads(request.content))
        return _reply("Here is what I found.")

    step = _chain(handler).chat([{"role": "user", "content": "x"}], TOOLS, answer_now=True)
    assert step.content == "Here is what I found." and sent[0]["tool_choice"] == "none"
