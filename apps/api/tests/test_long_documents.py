"""A long document is read at its start and end, and at the pages the AI asks for (A19, ADR 0083)."""

import copy
import io

import pytest
from ghostwatch_api.document_review import review_document

REVIEW = "You review one document"


def scan(pages: int) -> bytes:
    from PIL import Image

    images = [Image.new("RGB", (850, 1100), (255, 255, 255)) for _ in range(pages)]
    out = io.BytesIO()
    images[0].save(out, "PDF", save_all=True, append_images=images[1:])
    return out.getvalue()


class Asking:
    """An AI that, shown the start and end of a long document, asks for pages from its middle."""

    reader = "fake/model"

    def __init__(self):
        self.calls: list[dict] = []
        self.log: list[str] = []

    def ask(self, system, user):  # the record's own review, nothing found
        return {"findings": []}, self.reader

    def look(self, system, text, pictures):
        if not system.startswith(REVIEW):
            return {"findings": []}, self.reader
        import json

        shown = [p["page"] for p in json.loads(text)["pages"]]
        self.calls.append({"shown": shown, "may_ask": "look_at" in system})
        if "look_at" in system:  # the first round: it asks for two pages, one nobody can show
            found = []
            if shown[0] == 1:
                found = [
                    {"title": "No signature", "why": "The signature line is blank.", "page": 1}
                ]
            return {"findings": found, "look_at": [12, 13, 99, shown[0]]}, self.reader
        return {
            "findings": [{"title": "Late page", "why": "It says something else.", "page": 13}]
        }, self.reader


@pytest.fixture
def notice(accounts):
    pages = [
        f"Page {k + 1} of the notice. " + "Words of the notice of award. " * 5 for k in range(30)
    ]
    return {"pdf": scan(30), "pages": pages, "answer": {"findings": []}, "reader": "fake/model"}


def test_the_pages_asked_for_are_read_in_a_second_round(client, accounts, offline, run_project):
    ai = Asking()
    offline.chain = offline.vision = ai
    steps = run_project("19LONG01")
    reads = [s for s in steps if s["step"] == "read_pages"]
    # First the start and end of 30 pages, then the two pages the AI asked for.
    assert [s["pages"] for s in reads] == [[0, 1, 2, 3, 26, 27, 28, 29], [11, 12]]
    assert [c["shown"] for c in ai.calls] == [[1, 2, 3, 4], [27, 28, 29, 30], [12, 13]]
    assert [c["may_ask"] for c in ai.calls] == [True, True, False]

    admin = {"Authorization": f"Bearer {accounts['tokens']['administrator']}"}
    opened = client.get("/staff/projects/19LONG01", headers=admin).json()
    document = next(d for d in opened["draft"]["documents"] if d["doc_type"] == "notice_of_award")
    assert document["pages"] == 30
    assert document["read_pages"] == [1, 2, 3, 4, 12, 13, 27, 28, 29, 30]
    assert document["not_read"] == [*range(5, 12), *range(14, 27)]
    # Findings from both rounds, numbered on, each on its page of the document.
    assert [(f["key"], f["page"]) for f in document["red_flags"]] == [
        ("notice_of_award:1", 1),
        ("notice_of_award:2", 13),
    ]
    summary = next(s for s in opened["run"]["steps"] if "10 pages" in s["summary"])
    assert "in 10 pages of 30" in summary["summary"]
    # Any page of a long document can be shown, not only the first ones.
    shown = client.get("/staff/projects/19LONG01/documents/notice_of_award/pages/12", headers=admin)
    assert shown.status_code == 200 and shown.headers["content-type"] == "image/jpeg"


def test_what_the_ai_asks_for_is_limited_to_unread_pages_and_the_budget(offline):
    chain = copy.copy(Asking())
    texts = [f"text {n}" for n in (1, 2)]
    findings, _, dropped, asked = review_document(
        chain, {}, "notice_of_award", "Notice of Award", texts, [b"a", b"b"],
        numbers=[1, 2], unread=[3, 4, 5, 6], may_ask=2,
    )  # fmt: skip
    # It asks for 12, 13, 99 and page 1; none of them is among the unread pages here.
    assert asked == []
    assert [f["page"] for f in findings] == [1] and dropped == 0
