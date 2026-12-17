"""Running a project, one step per request, driven by an administrator's open page. The page takes
the next run, then asks what to do next until the run is finished:

- *record*: the ledger's checks on the imported record, or the record as the map has it;
- *review*: the AI's review of the whole record, beyond the rules' checks;
- *photos*: DPWH's photos of the project, loaded by the page and reviewed by a vision model;
- *document*: each linked document, reviewed by a vision model from its pages and their
  text. A scan is answered with its page count; the page asks for each page as a
  picture, reads it with OCR in the browser, and sends the text back;
- *finish*: the draft card.

Every step is recorded in Supabase as it finishes (the live trail), with the run's progress, so
any administrator's page can carry on a run left halfway.
"""

import base64
import datetime as dt
import hashlib
import io
import json
import tempfile
import time
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path
from typing import Annotated, Any

import duckdb
from fastapi import FastAPI, HTTPException, Request, Response
from ghostwatch_core.documents.ai import AllBusy, Chain
from ghostwatch_core.documents.extract import DOCUMENT_NAMES
from ghostwatch_core.documents.fetch import Fetcher, Refused, Unavailable
from ghostwatch_core.documents.sources import DOC_TYPES, Document, fetchable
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
from ghostwatch_core.dpwh import CONTRACT_ID, RAW_COLUMNS, data_gaps
from ghostwatch_core.ledger.bidders import build_bidders
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.location import locate_projects
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import RAW_SCHEMA, RawSnapshot, connect
from ghostwatch_core.ledger.record import (
    BIDDER_FIELDS,
    PROJECT_FIELDS,
    PROVENANCE,
    SITE_FIELDS,
    plain,
    project_record,
    published_entry,
)
from ghostwatch_core.ledger.redflags import build_red_flags
from ghostwatch_core.ledger.sites import place_components
from PIL import Image
from pydantic import BaseModel, Field, StringConstraints

from ghostwatch_api.auth import staff_member
from ghostwatch_api.changes import flat_record, what_changed
from ghostwatch_api.document_review import review_document
from ghostwatch_api.reference import reference
from ghostwatch_api.review import review
from ghostwatch_api.settings import ai_keys, page_budget
from ghostwatch_api.site_photos import VISION_CHAIN, choose, review_photos
from ghostwatch_api.supabase import Supabase

API = "https://api.transparency.dpwh.gov.ph/projects/"
GOVERNMENT_WORK = "No copyright: a work of the Philippine government (RA 8293, sec. 176)"
FOLDER = Path(tempfile.gettempdir()) / "ghostwatch-documents"  # fetched PDFs, while runs need them
UPLOADED = "uploaded-documents"
PageText = Annotated[str, StringConstraints(max_length=40_000)]


class Pictures(BaseModel):
    """The photos the step asked for, in its order, each a JPEG in base64."""

    pictures: list[Annotated[str, StringConstraints(max_length=3_000_000)]] = Field(max_length=6)


Fraction = Annotated[float, Field(ge=0, le=1)]


class Line(BaseModel):
    """A line the OCR read and where it is: left, top, right, bottom, as fractions of the page."""

    text: str = Field(max_length=2_000)
    box: tuple[Fraction, Fraction, Fraction, Fraction]


class ReadPages(BaseModel):
    pages: list[PageText] = Field(min_length=1, max_length=40)
    lines: list[Annotated[list[Line], Field(max_length=2_000)]] = Field(
        default_factory=list, max_length=40
    )


@contextmanager
def _timed(chain: Chain) -> Iterator[dict]:
    """How long an AI call took and what became of each model it tried, for the step's detail
    (so a slow run can be explained afterwards). Filled in even when the call fails."""
    if len(chain.log) > 500:
        del chain.log[:-100]
    mark = len(chain.log)
    started = time.monotonic()
    found: dict = {}
    try:
        yield found
    finally:
        found["seconds"] = round(time.monotonic() - started, 1)
        found["models"] = chain.log[mark:]


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def _jpeg(png: bytes) -> bytes:
    """A page picture as a JPEG, a fifth the size."""
    out = io.BytesIO()
    Image.open(io.BytesIO(png)).convert("RGB").save(out, "JPEG", quality=80)
    return out.getvalue()


def _json(value: Any) -> Any:
    return json.loads(json.dumps(value, default=str))


class Runner:
    def __init__(self, db: Supabase) -> None:
        self.db = db
        self.fetcher = Fetcher(FOLDER)
        self.chain = Chain(keys=ai_keys())
        self.vision = Chain(keys=ai_keys(), models=VISION_CHAIN)

    # --- the run's state -------------------------------------------------------------------

    def load(self, run_id: int) -> dict:
        run = self.db.rpc("run_for_step", {"p_run_id": run_id})
        if not run:
            raise HTTPException(404, "No run with this number.")
        if run["state"] != "running":
            raise HTTPException(409, "This run isn't running.")
        return run

    def record(self, run: dict, name: str | None, status: str = "", summary: str = "",
               detail: dict | None = None) -> None:  # fmt: skip
        """A step done: its line in the trail, and the run's progress so far."""
        self.db.rpc(
            "record_step",
            {
                "p_run_id": run["run_id"],
                "p_name": name,
                "p_status": status,
                "p_summary": summary,
                "p_detail": _json(detail or {}),
                "p_work": _json(run["work"]),
            },
        )

    def stop(self, run: dict, message: str) -> None:
        self.record(run, "Stopped", "failed", message[:500])
        self.db.rpc(
            "finish_run", {"p_run_id": run["run_id"], "p_draft": None, "p_error": message[:500]}
        )

    @staticmethod
    def next_step(run: dict) -> dict:
        work = run["work"]
        if not work.get("record_done"):
            return {"step": "record"}
        if not work.get("review_done"):
            return {"step": "review"}
        if not work.get("photos_done"):
            return {"step": "photos", "photos": choose(run.get("photos") or [])}
        done = work.get("documents_done", [])
        for doc_type in DOC_TYPES:
            if doc_type not in done:
                pending = (work.get("pending") or {}).get(doc_type)
                if pending:
                    return {"step": "read_pages", "doc_type": doc_type, "pages": pending["pages"]}
                return {"step": "document", "doc_type": doc_type}
        return {"step": "finish"}

    # --- step 1b: the AI's review of the record -----------------------------------

    def review_record(self, run: dict) -> None:
        work = run["work"]
        work["review_done"] = True
        flags = [f["code"] for f in work["record"].get("red_flags", [])]
        try:
            gaps = [g["field"] for g in work["record"].get("data_gaps", [])]
            # The record as DPWH published it.
            with _timed(self.chain) as took:
                findings, model, dropped = review(self.chain, run["record"], flags, gaps)
        except AllBusy as busy:
            work["review"] = {
                "findings": [],
                "skipped": "none of the free AI models gave an answer",
            }
            self.record(run, "AI review of the record", "skipped",
                        "Skipped: none of the free AI models gave an answer; run again later",
                        {"tried": str(busy).split("; ")} | took)  # fmt: skip
            return
        work["review"] = {"findings": findings, "model": model, "dropped": dropped}
        if findings:
            summary = (f"{_plural(len(findings), 'thing')} to look at, by {model}: "
                       + "; ".join(f["title"] for f in findings))  # fmt: skip
        else:
            summary = f"Nothing more to look at, by {model}"
        if dropped:
            summary += f" ({_plural(dropped, 'finding')} dropped: not grounded in the record)"
        self.record(run, "AI review of the record", "warning" if findings else "done",
                    summary[:500], {"findings": findings} | took)  # fmt: skip

    # --- step 1c: the review of DPWH's photos -----------------------------------

    def review_photos(self, run: dict, pictures: list[bytes]) -> None:
        work = run["work"]
        name = "Photo review"
        chosen = choose(run.get("photos") or [])
        if len(pictures) != len(chosen):
            raise HTTPException(422, f"This step reviews exactly {len(chosen)} photos.")
        work["photos_done"] = True
        work["photo_review"] = None
        if run.get("photos") is None:
            self.record(run, name, "skipped",
                        "Skipped: this project's photo list wasn't read; fetch it again")  # fmt: skip
            return
        if not chosen:
            self.record(run, name, "skipped", "DPWH has no photos of this project")
            return
        try:
            with _timed(self.vision) as took:
                findings, model, dropped = review_photos(
                    self.vision, run["record"], chosen, pictures
                )
        except AllBusy as busy:
            self.record(run, name, "skipped",
                        "Skipped: none of the free vision models gave an answer; run again later",
                        {"tried": str(busy).split("; ")} | took)  # fmt: skip
            return
        work["photo_review"] = {"photos": chosen, "findings": findings, "model": model}
        looked = _plural(len(chosen), "photo")
        if findings:
            summary = (f"{_plural(len(findings), 'thing')} to look at in {looked}, by {model}: "
                       + "; ".join(f["title"] for f in findings))  # fmt: skip
        else:
            summary = f"Nothing wrong seen in {looked}, by {model}"
        if dropped:
            summary += f" ({_plural(dropped, 'finding')} dropped)"
        self.record(run, name, "warning" if findings else "done", summary[:500],
                    {"findings": findings} | took)  # fmt: skip

    # --- step 1: the record ----------------------------------------------------------------

    def check_record(self, run: dict) -> None:
        ref = reference(self.db)
        changes = what_changed(
            run["record"], run["comparison"], flat_record(run.get("published_record"))
        )
        with tempfile.TemporaryDirectory(prefix="ghostwatch-run-") as folder:
            raw = self._raw(run, Path(folder))
            con = connect(raw, f"run-{run['run_id']}")
            projects_report = build_projects(con)
            bidders = build_bidders(con)
            components = build_components(con)
            summary = (
                "A project not on the map"
                if run["comparison"] == "new"
                else f"Changed since the map's data: {'; '.join(changes)}"
            )
            self.record(run, "Read the record", "done", summary[:500],
                        {"comparison": run["comparison"], "changes": changes})  # fmt: skip
            self.record(
                run,
                "Build the record",
                "done",
                f"{_plural(bidders['bidders'], 'bidder')}, "
                f"{_plural(components['components'], 'component')}",
                {"projects": projects_report, "bidders": bidders, "components": components},
            )
            points = con.execute(
                "select longitude, latitude from components "
                "where latitude is not null and longitude is not null"
            ).fetchall()
            shapes = ref.shapes_near([p[0] for p in points], [p[1] for p in points])
            placed = place_components(con, shapes, ref.psgc, ref.names)
            locate_projects(con)
            by = placed["placed_by"]
            parts = [
                f"{by.get('coordinates', 0)} in a barangay",
                *([f"{by['municipal_waters']} in municipal waters"] if by.get("municipal_waters") else []),
                *([f"{by['labels']} by their labels only"] if by.get("labels") else []),
                *([f"{by['nowhere']} not placed"] if by.get("nowhere") else []),
            ]  # fmt: skip
            self.record(
                run,
                "Place the sites",
                "done" if placed["components"] else "warning",
                f"{_plural(placed['components'], 'component')}: {', '.join(parts)}"
                if placed["components"]
                else "The record lists no components",
                {"placed": placed},
            )
            build_red_flags(con, ref.labels)
            card = self._card(con)
            con.close()
        card["data_gaps"] = data_gaps(run["record"])
        flags = card["red_flags"]
        codes = sorted({f["code"] for f in flags})
        run["work"] = {
            "record_done": True,
            "record": card,
            # which of DPWH's answers the draft is built from: public with it
            "record_sha256": run["import_sha256"],
            "documents_done": [],
        }
        self.record(
            run,
            "Check the record",
            "warning" if flags else "done",
            f"{_plural(len(flags), 'red flag')}: {', '.join(codes)}" if flags else "No red flags",
            {"red_flags": flags},
        )

    @staticmethod
    def _raw(run: dict, folder: Path) -> RawSnapshot:
        """The imported record as a one-row raw table, with its provenance."""
        record = run["record"]
        reason = record.get("nysReason")
        row = record | {"nysReason": json.loads(reason) if isinstance(reason, str) else reason}
        source = folder / "record.json"
        source.write_text(json.dumps([row], default=str), encoding="utf-8")
        path = folder / "raw.parquet"
        columns = "{" + ", ".join(f"'{k}': '{v}'" for k, v in RAW_SCHEMA.items()) + "}"
        names = ", ".join(f'"{c}"' for c in RAW_COLUMNS)
        duckdb.execute(
            f"copy (select {names} from read_json('{source.as_posix()}', columns = {columns}, "
            f"format = 'array')) to '{path.as_posix()}' (format parquet)"
        )
        return RawSnapshot(
            path=path,
            source=f"api.transparency.dpwh.gov.ph (imported by an administrator, {run['contract_id']})",
            license=GOVERNMENT_WORK,
            url=API + run["contract_id"],
            retrieved_at=dt.datetime.fromisoformat(run["imported_at"]),
            sha256=run["import_sha256"],
        )  # fmt: skip

    @staticmethod
    def _card(con: duckdb.DuckDBPyConnection) -> dict:
        def rows(sql: str) -> list[dict]:
            cursor = con.execute(sql)
            names = [d[0] for d in cursor.description]
            return [dict(zip(names, r, strict=True)) for r in cursor.fetchall()]

        (project,) = rows(f"select {', '.join(PROJECT_FIELDS + PROVENANCE)} from projects")
        if "psgc_barangay" in {d[0] for d in con.execute("describe components").fetchall()}:
            sites = rows(f"select {', '.join(SITE_FIELDS)} from components order by position")
        else:  # before the sites are placed
            sites = []
        bidders = rows(f"select {', '.join(BIDDER_FIELDS)} from bidders order by position")
        return plain(project_record(project, sites, bidders))

    # --- step 2: each document -------------------------------------------------------------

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
            pictures = [_jpeg(page_picture(path, k)) for k in plan]
        except Unreadable as error:
            return self._unreadable(run, doc_type, known, str(error), "Couldn't be read")
        before = earlier["read"] if earlier else []
        left = 0 if earlier else max(0, page_budget() - len(plan))
        unread = [k + 1 for k in range(total) if k not in plan and k not in before]
        name = DOCUMENT_NAMES[doc_type].split(" (")[0]
        try:
            with _timed(self.vision) as took:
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
        looked = _plural(len(read_pages), "page")
        if finding["not_read"]:
            looked += f" of {total}"
        lead = (f"{_plural(len(findings), 'thing')} to look at in {looked}"
                if findings else f"Nothing wrong seen in {looked}")  # fmt: skip
        summary = f"{lead}; read from {read_from} ({how}) by {model}"
        if findings:
            summary += ": " + "; ".join(f["title"] for f in findings)
        if dropped:
            summary += f" ({_plural(dropped, 'finding')} dropped)"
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
            return _jpeg(page_picture(path, index))
        except Unreadable as error:
            raise HTTPException(404, f"The page isn't available: {error}") from error

    # --- step 3: the card ------------------------------------------------------------------

    def finish(self, run: dict) -> None:
        work = run["work"]
        entry = published_entry(work["record"])
        # The AI's findings travel with the record; only those an administrator marks as holding
        # up are published (publish_project).
        entry["record"]["ai_review"] = (work.get("review") or {}).get("findings", [])
        entry["record"]["photo_review"] = work.get("photo_review")
        documents = [work["documents"][d] for d in DOC_TYPES if d in work.get("documents", {})]
        self.record(run, "Prepare the card", "done",
                    "Draft ready: review it, then publish it to the map", {"band": entry["row"]["band"]})  # fmt: skip
        self.db.rpc(
            "finish_run",
            {"p_run_id": run["run_id"],
             "p_draft": _json({"entry": entry, "documents": documents,
                               "record_sha256": work.get("record_sha256")}),
             "p_error": None},
        )  # fmt: skip


def add_run_routes(app: FastAPI, db: Supabase) -> None:
    runner = Runner(db)
    app.state.runner = runner  # tests swap in a stand-in AI model and fetcher

    def guarded(run: dict, action: Callable[[], object]) -> dict:
        try:
            action()
        except HTTPException:
            raise
        # The run stops with its reason; the API goes on.
        except Exception as error:
            runner.stop(run, f"{type(error).__name__}: {error}")
            return {"step": "stopped"}
        return runner.next_step(runner.load(run["run_id"]))

    @app.post("/staff/runs/take")
    def take(request: Request) -> dict:
        """The next run for this page: one left halfway, else the oldest queued (or none)."""
        me = staff_member(db, request, need="administrator")
        taken = db.rpc("take_run", {"p_runner": f"page:{me.email}"})
        return {"run": taken}

    @app.get("/staff/runs/{run_id}/next")
    def next_step(run_id: int, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        return runner.next_step(runner.load(run_id))

    @app.post("/staff/runs/{run_id}/record")
    def record(run_id: int, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        if run["work"].get("record_done"):
            raise HTTPException(409, "The record is already checked.")
        return guarded(run, lambda: runner.check_record(run))

    @app.post("/staff/runs/{run_id}/review")
    def review_step(run_id: int, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        if runner.next_step(run) != {"step": "review"}:
            raise HTTPException(409, "That isn't the run's next step.")
        return guarded(run, lambda: runner.review_record(run))

    @app.post("/staff/runs/{run_id}/photos")
    def photos_step(run_id: int, body: Pictures, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        if runner.next_step(run)["step"] != "photos":
            raise HTTPException(409, "That isn't the run's next step.")
        try:
            pictures = [base64.b64decode(p, validate=True) for p in body.pictures]
        except ValueError as error:
            raise HTTPException(422, "A photo wasn't readable.") from error
        if any(not p.startswith(b"\xff\xd8") for p in pictures):
            raise HTTPException(422, "The photos come as JPEG.")
        return guarded(run, lambda: runner.review_photos(run, pictures))

    @app.post("/staff/runs/{run_id}/documents/{doc_type}")
    def document(run_id: int, doc_type: str, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        step = runner.next_step(run)
        if step != {"step": "document", "doc_type": doc_type}:
            raise HTTPException(409, "That isn't the run's next step.")
        return guarded(run, lambda: runner.document(run, doc_type))

    @app.get("/staff/projects/{contract_id}/documents/{doc_type}/pages/{index}")
    def reviewed_page(contract_id: str, doc_type: str, index: int, request: Request) -> Response:
        staff_member(db, request, need="administrator")
        if doc_type not in DOC_TYPES or not CONTRACT_ID.match(contract_id):
            raise HTTPException(404, "No such document.")
        picture = runner.draft_page(contract_id.upper(), doc_type, index)
        return Response(picture, media_type="image/jpeg", headers={"Cache-Control": "no-store"})

    @app.get("/staff/runs/{run_id}/documents/{doc_type}/pages/{index}")
    def page(run_id: int, doc_type: str, index: int, request: Request) -> Response:
        staff_member(db, request, need="administrator")
        picture = runner.page(runner.load(run_id), doc_type, index)
        return Response(picture, media_type="image/png", headers={"Cache-Control": "no-store"})

    @app.post("/staff/runs/{run_id}/documents/{doc_type}/text")
    def read_pages(run_id: int, doc_type: str, body: ReadPages, request: Request) -> dict:
        """The pages' text, as the page's OCR read them."""
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        pending = (run["work"].get("pending") or {}).get(doc_type)
        if not pending:
            raise HTTPException(409, "This document isn't waiting to be read.")
        known = {k: v for k, v in pending.items() if k != "pages"}
        if len(body.pages) != len(pending["pages"]):
            raise HTTPException(422, "The text of every page asked for is needed.")
        # (Pages asked for in a second round may be blank: the first round's review stands.)
        if not known.get("earlier") and len("\n".join(body.pages).strip()) < 40:
            return guarded(run, lambda: runner._unreadable(
                run, doc_type, known, "no readable text, even by OCR", "Couldn't be read"))  # fmt: skip
        lines = [[line.model_dump() for line in page] for page in body.lines]
        plan = pending["pages"]
        return guarded(
            run, lambda: runner.read(run, doc_type, body.pages, "ocr", known, lines, plan)
        )

    @app.post("/staff/runs/{run_id}/finish")
    def finish(run_id: int, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        if runner.next_step(run) != {"step": "finish"}:
            raise HTTPException(409, "The run has steps left.")
        try:
            runner.finish(run)
        # The run stops with its reason.
        except Exception as error:
            runner.stop(run, f"{type(error).__name__}: {error}")
            return {"step": "stopped"}
        return {"step": "done"}
