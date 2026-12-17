"""The steps that read each document."""

import datetime as dt
import hashlib
from pathlib import Path

from fastapi import HTTPException
from ghostwatch_core.documents.ai import AllBusy
from ghostwatch_core.documents.extract import DOCUMENT_NAMES
from ghostwatch_core.documents.fetch import Refused, Unavailable
from ghostwatch_core.documents.sources import Document, fetchable
from ghostwatch_core.documents.text import (
    Unreadable,
    page_lines,
    page_picture,
    page_texts,
    page_total,
    pages_text,
    quote_boxes,
    reading_plan,
)

from ghostwatch_api.document_review import review_document
from ghostwatch_api.runs.state import RunState
from ghostwatch_api.runs.support import FOLDER, UPLOADED, jpeg, plural, timed
from ghostwatch_api.settings import page_budget


class DocumentSteps(RunState):
    """The steps that read each linked document, and the pages of a reviewed one."""

    def _source(self, run: dict, doc_type: str) -> tuple[str, str | None]:
        """("uploaded" | "link" | "blocked" | "none", the address it is read from). A blocked
        link is said to be blocked: no other copy is read in its place."""
        url = run["work"]["record"].get(f"{doc_type}_url")
        if doc_type in run["uploaded_documents"]:
            return "uploaded", url
        if fetchable(url):
            return "link", url
        if url:
            return "blocked", url
        return "none", None

    def _file(self, run: dict, doc_type: str) -> tuple[Path, dict]:
        """The document's PDF on this server (fetched or downloaded once), and where it came from."""
        how, url = self._source(run, doc_type)
        if how == "uploaded":
            item = run["uploaded_documents"][doc_type]
            path = FOLDER / run["contract_id"] / f"{doc_type}.uploaded.pdf"
            if not path.exists() or hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
                data = self.db.download(UPLOADED, item["storage_path"])
                if hashlib.sha256(data).hexdigest() != item["sha256"]:
                    raise Unavailable("the uploaded file changed since it was uploaded")
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_bytes(data)
            return path, {"url": run["work"]["record"].get(f"{doc_type}_url"),
                          "retrieved_at": item["uploaded_at"], "sha256": item["sha256"],
                          "read_from": "the PDF an administrator uploaded"}  # fmt: skip
        if url is None:
            raise Unavailable("the record has no link to this document")
        got = self.fetcher.get(Document(run["contract_id"], doc_type, url))
        return got.path, {"url": url, "retrieved_at": got.retrieved_at, "sha256": got.sha256,
                          "read_from": "its link"}  # fmt: skip

    def _done(self, run: dict, doc_type: str, finding: dict | None, status: str, summary: str,
              detail: dict | None = None) -> None:  # fmt: skip
        work = run["work"]
        work.setdefault("documents", {})
        if finding is not None:
            work["documents"][doc_type] = finding
        work["documents_done"] = [*work.get("documents_done", []), doc_type]
        (work.get("pending") or {}).pop(doc_type, None)
        name = DOCUMENT_NAMES[doc_type].split(" (")[0]
        self.record(run, f"Read the {name}", status, summary,
                    detail if detail is not None else dict(finding or {}))  # fmt: skip

    def document(self, run: dict, doc_type: str) -> None:
        how, url = self._source(run, doc_type)
        base = {"doc_type": doc_type, "url": url}
        if how == "none":
            return self._done(run, doc_type, None, "skipped", "No link in the record")
        if how == "blocked":
            assert url is not None  # a link that is blocked is a link
            host = url.split("/")[2] if "://" in url else url
            if url.lower().split("?")[0].endswith(".zip"):
                why = f"{host}'s link is a ZIP bundle, which GhostWatch doesn't fetch"
                lead = "Not fetched: the link is a ZIP bundle, which GhostWatch doesn't fetch. "
            else:
                why = f"{host} blocks automated requests"
                lead = f"Not fetched: {host} blocks automated requests, so GhostWatch never fetches it. "
            return self._done(
                run,
                doc_type,
                base | {"status": "not_fetched", "reason": why},
                "warning",
                lead + "Open the link in your browser, save the file (a PDF, or the ZIP as it "
                "is), and upload it on the Documents tab.",
            )
        if run["work"].get("refused") and how != "uploaded":
            return self._done(
                run, doc_type,
                base | {"status": "not_fetched", "reason": "the host refused an earlier request"},
                "warning", "Not fetched: the document host refused an earlier request in this run",
            )  # fmt: skip
        try:
            path, origin = self._file(run, doc_type)
        except Refused as error:
            run["work"]["refused"] = True
            return self._done(
                run, doc_type, base | {"status": "not_fetched", "reason": f"the host refused ({error})"},
                "failed", f"The host refused ({error}); nothing more is fetched from it in this run",
            )  # fmt: skip
        except Unavailable as error:
            return self._unreadable(run, doc_type, base, str(error), "Couldn't be had")
        try:
            total = page_total(path)
            plan = reading_plan(total, page_budget())
            texts = page_texts(path, plan)
        except Unreadable as error:
            return self._unreadable(run, doc_type, base | origin, str(error), "Couldn't be read")
        known = base | origin | {"total": total}
        if texts is not None:
            return self.read(run, doc_type, texts, "text", known, plan=plan)
        # A scan: the page reads the pages to read with OCR, one by one.
        run["work"].setdefault("pending", {})[doc_type] = known | {"pages": plan}
        self.record(run, None)

    def _unreadable(self, run: dict, doc_type: str, known: dict, why: str, lead: str) -> None:
        self._done(run, doc_type, known | {"status": "unreadable", "reason": why, "red_flags": []},
                   "warning", f"{lead}: {why}")  # fmt: skip

    def page(self, run: dict, doc_type: str, index: int) -> bytes:
        if doc_type not in (run["work"].get("pending") or {}):
            raise HTTPException(409, "This document isn't waiting to be read.")
        path, _ = self._file(run, doc_type)
        try:
            return page_picture(path, index)
        except Unreadable as error:
            raise HTTPException(404, str(error)) from error

    def read(
        self, run: dict, doc_type: str, texts: list[str], text_source: str, known: dict,
        lines: list[list[dict]] | None = None, plan: list[int] | None = None,
    ) -> None:  # fmt: skip
        """The AI's review of the document: the pages to read as pictures, with their text. `plan`
        is those pages' places in the document (from 0), all of it by default;
        `lines` is where the OCR read each line (the PDF's own text is placed here). A long
        document is read at its start and end first; the AI may ask for pages from the rest,
        which are read in a second round within the page budget."""
        plan = plan if plan is not None else list(range(len(texts)))
        total = known.get("total") or len(plan)
        earlier = known.get("earlier")  # the first round, when these are the pages asked for
        known = {k: v for k, v in known.items() if k not in ("earlier", "total")}
        path, _ = self._file(run, doc_type)
        try:
            pictures = [jpeg(page_picture(path, k)) for k in plan]
        except Unreadable as error:
            return self._unreadable(run, doc_type, known, str(error), "Couldn't be read")
        before = earlier["read"] if earlier else []
        left = 0 if earlier else max(0, page_budget() - len(plan))
        unread = [k + 1 for k in range(total) if k not in plan and k not in before]
        name = DOCUMENT_NAMES[doc_type].split(" (")[0]
        try:
            with timed(self.vision) as took:
                findings, model, dropped, asked = review_document(
                    self.vision,
                    run["record"],
                    doc_type,
                    name,
                    texts,
                    pictures,
                    numbers=[k + 1 for k in plan],
                    unread=unread,
                    may_ask=left,
                    kept_before=len(earlier["findings"]) if earlier else 0,
                )
        except AllBusy as busy:
            return self._done(
                run, doc_type,
                known | {"status": "abstained", "text_source": text_source, "red_flags": []},
                "warning", "No free vision model could read it now (their limits); run again later",
                {"tried": str(busy).split("; ")} | took,
            )  # fmt: skip
        if lines is None:
            try:
                lines = page_lines(path, plan)
            except Unreadable:  # the review stands; its passages just aren't marked on the page
                lines = []
        for found in findings:
            at = found["page"] - 1
            if found["quote"] and at in plan and plan.index(at) < len(lines):
                found["marks"] = quote_boxes(found["quote"], lines[plan.index(at)])
        if earlier:
            findings = [*earlier["findings"], *findings]
            dropped += earlier["dropped"]
        if asked and not earlier:
            more = [k - 1 for k in asked]
            round_one = {"findings": findings, "dropped": dropped, "read": plan, "model": model}
            carried = known | {"total": total, "earlier": round_one}
            if text_source == "text":  # a text PDF has them at once
                try:
                    return self.read(
                        run, doc_type, pages_text(path, more), "text", carried, plan=more
                    )
                except Unreadable as error:
                    return self._unreadable(run, doc_type, known, str(error), "Couldn't be read")
            # A scan: the page reads the pages asked for, as it read the first ones.
            run["work"].setdefault("pending", {})[doc_type] = carried | {"pages": more}
            return self.record(run, None)
        read_pages = sorted({*before, *plan})
        finding = known | {
            "status": "read",
            "text_source": text_source,
            "reader": model,
            "pages": total,
            "read_pages": [k + 1 for k in read_pages],
            "not_read": [k + 1 for k in range(total) if k not in read_pages],
            "red_flags": findings,
            "checked_at": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        }
        how = "OCR in the browser" if text_source == "ocr" else "its text"
        read_from = known.get("read_from", "its link")
        looked = plural(len(read_pages), "page")
        if finding["not_read"]:
            looked += f" of {total}"
        lead = (f"{plural(len(findings), 'thing')} to look at in {looked}"
                if findings else f"Nothing wrong seen in {looked}")  # fmt: skip
        summary = f"{lead}; read from {read_from} ({how}) by {model}"
        if findings:
            summary += ": " + "; ".join(f["title"] for f in findings)
        if dropped:
            summary += f" ({plural(dropped, 'finding')} dropped)"
        self._done(run, doc_type, finding, "warning" if findings else "done", summary[:500],
                   finding | took)  # fmt: skip

    def draft_file(self, contract_id: str, doc_type: str) -> tuple[Path, dict]:
        """A reviewed document's PDF on this server, the very file the review read: fetched or
        downloaded again, and checked against the fingerprint it was reviewed with."""
        rows = self.db.select(
            "project_work", {"contract_id": f"eq.{contract_id}", "select": "draft"}
        )
        documents = ((rows[0].get("draft") or {}) if rows else {}).get("documents") or []
        document = next((d for d in documents if d.get("doc_type") == doc_type), None)
        if not document or not document.get("sha256"):
            raise HTTPException(404, "This document wasn't read.")
        uploaded = self.db.select(
            "uploaded_documents",
            {"contract_id": f"eq.{contract_id}", "doc_type": f"eq.{doc_type}",
             "select": "storage_path,sha256,uploaded_at"},
        )  # fmt: skip
        run = {
            "contract_id": contract_id,
            "uploaded_documents": {doc_type: uploaded[0]} if uploaded else {},
            "work": {"record": {f"{doc_type}_url": document.get("url")}},
        }
        try:
            path, origin = self._file(run, doc_type)
        except (Refused, Unavailable, Unreadable) as error:
            raise HTTPException(404, f"The page isn't available: {error}") from error
        if origin["sha256"] != document["sha256"]:
            raise HTTPException(409, "The file changed since it was reviewed: run it again.")
        return path, origin

    def draft_page(self, contract_id: str, doc_type: str, index: int) -> bytes:
        """A page of a reviewed document, as a picture: from the same file the review read."""
        path, _ = self.draft_file(contract_id, doc_type)
        try:
            return jpeg(page_picture(path, index))
        except Unreadable as error:
            raise HTTPException(404, f"The page isn't available: {error}") from error
