"""Running a project, one step per request, driven by an administrator's open page (A17 step 4,
ADR 0031). The page takes the next run, then asks what to do next until the run is finished:

- *record*: the ledger's checks on the imported record (A1), or the record as the map has it;
- *review*: the AI's review of the whole record, beyond the rules' checks (ADR 0051);
- *satellite*: before and after pictures of the site, compared by a vision model (ADR 0051);
- *document*: each linked document (A14). A PDF with text inside is read here; a scan is answered
  with its page count, the page asks for each page as a picture, reads it with OCR in the browser,
  and sends the text back;
- *finish*: the draft card.

Every step is recorded in Supabase as it finishes (the live trail), with the run's progress, so
any administrator's page can carry on a run left halfway.
"""

import copy
import datetime as dt
import gzip
import hashlib
import json
import tempfile
from functools import lru_cache
from pathlib import Path
from typing import Annotated, Any

import duckdb
import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from ghostwatch_core.documents.ai import AllBusy, Chain
from ghostwatch_core.documents.compare import check_ai_flags, compare, record_from
from ghostwatch_core.documents.extract import DOCUMENT_NAMES, extract
from ghostwatch_core.documents.fetch import Fetcher, Refused, Unavailable
from ghostwatch_core.documents.sources import DOC_TYPES, Document, fetchable
from ghostwatch_core.documents.text import Unreadable, page_count, page_picture, text_inside
from ghostwatch_core.dpwh import RAW_COLUMNS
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
from pydantic import BaseModel, Field, StringConstraints

from ghostwatch_api.auth import staff_member
from ghostwatch_api.projects import data_source, projects, read_data
from ghostwatch_api.reference import map_manifest, reference
from ghostwatch_api.review import review
from ghostwatch_api.satellite import VISION_CHAIN, NoPictures, Sky
from ghostwatch_api.satellite import check as satellite_check
from ghostwatch_api.settings import ai_keys
from ghostwatch_api.supabase import Supabase

API = "https://api.transparency.dpwh.gov.ph/projects/"
GOVERNMENT_WORK = "No copyright: a work of the Philippine government (RA 8293, sec. 176)"
FOLDER = Path(tempfile.gettempdir()) / "ghostwatch-documents"  # fetched PDFs, while runs need them
UPLOADED = "uploaded-documents"
# What changed since the map's data, for an imported record (named in the trail).
COMPARED = ("status", "progress", "award_amount", "contractor_raw", "start_date",
            "completion_date", "contract_effectivity_date", "date_of_award", "budget")  # fmt: skip

PageText = Annotated[str, StringConstraints(max_length=40_000)]


class ReadPages(BaseModel):
    pages: list[PageText] = Field(min_length=1, max_length=8)


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def _json(value: Any) -> Any:
    return json.loads(json.dumps(value, default=str))


@lru_cache(maxsize=8)
def _details(chunk: int) -> list[dict]:
    return json.loads(read_data(data_source(), f"details/{chunk:04d}.json"))


@lru_cache(maxsize=8)
def _source_chunk(chunk: int) -> list[dict]:
    folder = map_manifest().get("source_records")
    return json.loads(gzip.decompress(read_data(data_source(), f"{folder}/{chunk:04d}.json.gz")))


def source_record(contract_id: str) -> dict | None:
    """The project's original record in the data the map was built from (the raw columns, as
    DPWH's data gave them), or None if it isn't on the map or the data holds no originals."""
    index = projects().index.get(contract_id)
    if index is None or not map_manifest().get("source_records"):
        return None
    size = map_manifest()["chunk_size"]
    return copy.deepcopy(_source_chunk(index // size)[index % size])


def map_record(contract_id: str) -> dict | None:
    """The project's full record as the map has it (its details chunk), or None if not on it."""
    index = projects().index.get(contract_id)
    if index is None:
        return None
    size = map_manifest()["chunk_size"]
    return copy.deepcopy(_details(index // size)[index % size])


class Runner:
    def __init__(self, db: Supabase) -> None:
        self.db = db
        self.fetcher = Fetcher(FOLDER)
        self.chain = Chain(keys=ai_keys())
        self.sky = Sky()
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
        if not work.get("satellite_done"):
            return {"step": "satellite"}
        done = work.get("documents_done", [])
        for doc_type in DOC_TYPES:
            if doc_type not in done:
                pending = (work.get("pending") or {}).get(doc_type)
                if pending:
                    return {"step": "read_pages", "doc_type": doc_type, "pages": pending["pages"]}
                return {"step": "document", "doc_type": doc_type}
        return {"step": "finish"}

    # --- step 1b: the AI's review of the record (ADR 0051) -----------------------------------

    def review_record(self, run: dict) -> None:
        work = run["work"]
        work["review_done"] = True
        # The Contract Details as DPWH published them, when imported; else the map's record.
        details = run.get("record") if run["source"] == "import" and run.get("record") else None
        flags = [f["code"] for f in work["record"].get("red_flags", [])]
        try:
            findings, model, dropped = review(self.chain, details or work["record"], flags)
        except AllBusy as busy:
            work["review"] = {
                "findings": [],
                "skipped": "none of the free AI models gave an answer",
            }
            self.record(run, "AI review of the record", "skipped",
                        "Skipped: none of the free AI models gave an answer; run again later",
                        {"tried": str(busy).split("; ")})  # fmt: skip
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
                    summary[:500], {"findings": findings})  # fmt: skip

    # --- step 1c: the satellite check (ADR 0051) --------------------------------------------

    def satellite(self, run: dict) -> None:
        work = run["work"]
        work["satellite_done"] = True
        name = "Satellite check"
        try:
            seen = satellite_check(self.sky, self.vision, work["record"])
        except NoPictures as why:
            work["satellite"] = None
            self.record(run, name, "skipped", f"Nothing to compare: {why}")
            return
        except AllBusy as busy:
            work["satellite"] = None
            self.record(run, name, "skipped",
                        "Skipped: none of the free vision models gave an answer; run again later",
                        {"tried": str(busy).split("; ")})  # fmt: skip
            return
        except httpx.HTTPError as error:
            work["satellite"] = None
            self.record(run, name, "skipped",
                        f"Skipped: the Planetary Computer didn't answer ({type(error).__name__})")  # fmt: skip
            return
        work["satellite"] = seen
        words = {"visible": "A change is visible", "not_visible": "No change visible",
                 "unclear": "Can't tell"}  # fmt: skip
        summary = (f"{words[seen['change']]}: {seen['what']} (pictures from "
                   f"{seen['before']['date']} and {seen['after']['date']}, by {seen['model']})")  # fmt: skip
        self.record(run, name, "warning" if seen["change"] == "not_visible" else "done",
                    summary[:500], {"satellite": seen})  # fmt: skip

    # --- step 1: the record ----------------------------------------------------------------

    def check_record(self, run: dict) -> None:
        ref = reference(self.db)
        published = map_record(run["contract_id"])
        if run["source"] == "current":
            if published is None:
                raise HTTPException(409, "This project isn't on the map's data.")
            codes = sorted({f["code"] for f in published["red_flags"]})
            self.record(
                run,
                "Read the record",
                "done",
                f"As the map has it (ledger {published['snapshot_id']}, checked when it was built: "
                + (f"{_plural(len(published['red_flags']), 'red flag')}: {', '.join(codes)})"
                   if codes else "no red flags)"),
            )  # fmt: skip
            run["work"] = {"record_done": True, "record": published, "documents_done": []}
            self.record(run, None)
            return

        with tempfile.TemporaryDirectory(prefix="ghostwatch-run-") as folder:
            raw = self._raw(run, Path(folder))
            con = connect(raw, f"run-{run['run_id']}")
            projects_report = build_projects(con)
            bidders = build_bidders(con)
            components = build_components(con)
            cursor = con.execute(f"select {', '.join(COMPARED)} from projects")
            imported = plain(dict(zip(COMPARED, cursor.fetchone(), strict=True)))
            changed = _changes(published, imported) if published else []
            summary = {
                "new": "Imported record: a project not on the map",
                "unchanged": "Imported record: the same as the map's",
                "changed": "Imported record: changed since the map's data"
                + (f" ({', '.join(changed)})" if changed else ""),
            }[run["comparison"]]
            self.record(run, "Read the record", "done", summary,
                        {"comparison": run["comparison"], "changed": changed})  # fmt: skip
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
        flags = card["red_flags"]
        codes = sorted({f["code"] for f in flags})
        run["work"] = {"record_done": True, "record": card, "documents_done": []}
        self.record(
            run,
            "Check the record",
            "warning" if flags else "done",
            f"{_plural(len(flags), 'red flag')}: {', '.join(codes)}" if flags else "No red flags",
            {"red_flags": flags},
        )

    @staticmethod
    def _raw(run: dict, folder: Path) -> RawSnapshot:
        """The imported record as a one-row raw table, with its provenance (B9)."""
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
    def _card(con) -> dict:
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
        """("uploaded" | "link" | "mirror" | "blocked" | "none", the address it is read from)."""
        url = run["work"]["record"].get(f"{doc_type}_url")
        if doc_type in run["uploaded_documents"]:
            return "uploaded", url
        if fetchable(url):
            return "link", url
        if url:
            published = map_record(run["contract_id"])
            mirror = (published or {}).get(f"{doc_type}_url")
            if fetchable(mirror):
                return "mirror", mirror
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
        got = self.fetcher.get(Document(run["contract_id"], doc_type, url))
        origin = "the mirror copy on dcs.infrawatch.ph" if how == "mirror" else "its link"
        return got.path, {"url": url, "retrieved_at": got.retrieved_at, "sha256": got.sha256,
                          "read_from": origin}  # fmt: skip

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
                    detail if detail is not None else {k: v for k, v in (finding or {}).items()})  # fmt: skip

    def document(self, run: dict, doc_type: str) -> None:
        how, url = self._source(run, doc_type)
        base = {"doc_type": doc_type, "url": url}
        if how == "none":
            return self._done(run, doc_type, None, "skipped", "No link in the record")
        if how == "blocked":
            host = url.split("/")[2] if "://" in url else url
            return self._done(
                run,
                doc_type,
                base | {"status": "not_fetched", "reason": f"{host} blocks automated requests"},
                "warning",
                f"Not fetched: {host} blocks automated requests, so GhostWatch never fetches it. "
                "Open the link in your browser, save the PDF, and upload it here; then run again.",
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
            text = text_inside(path)
            if text is None:
                pages = page_count(path)
        except Unreadable as error:
            return self._unreadable(run, doc_type, base | origin, str(error), "Couldn't be read")
        if text is not None:
            return self.read(run, doc_type, text, "text", base | origin)
        # A scan: the page reads it with OCR, page by page.
        run["work"].setdefault("pending", {})[doc_type] = base | origin | {"pages": pages}
        self.record(run, None)

    def _unreadable(self, run: dict, doc_type: str, known: dict, why: str, lead: str) -> None:
        flag = {"code": "doc_unreadable", "field": None, "value": None, "found": why,
                "quote": None, "by": "rules"}  # fmt: skip
        self._done(run, doc_type, known | {"status": "unreadable", "red_flags": [flag]},
                   "warning", f"{lead}: {why}")  # fmt: skip

    def page(self, run: dict, doc_type: str, index: int) -> bytes:
        if doc_type not in (run["work"].get("pending") or {}):
            raise HTTPException(409, "This document isn't waiting to be read.")
        path, _ = self._file(run, doc_type)
        try:
            return page_picture(path, index)
        except Unreadable as error:
            raise HTTPException(404, str(error)) from error

    def read(self, run: dict, doc_type: str, text: str, text_source: str, known: dict) -> None:
        """The AI's reading of a document's text, compared with the record (A14, ADR 0030)."""
        ref = reference(self.db)
        record = run["work"]["record"]
        try:
            reading = extract(self.chain, text, doc_type, record.get("description"))
        except AllBusy:
            return self._done(
                run, doc_type, known | {"status": "abstained", "text_source": text_source},
                "warning", "No free AI model could read it now (their limits); run again later",
            )  # fmt: skip
        facts = record_from(record, ref.index)
        flags = compare(doc_type, reading.facts, text, facts, ref.index)
        flags += check_ai_flags(reading.flags, facts, ref.index)
        finding = known | {
            "status": "read",
            "text_source": text_source,
            "reader": reading.reader,
            "facts": reading.facts,
            "red_flags": flags,
            "checked_at": dt.datetime.now(dt.UTC).isoformat(timespec="seconds"),
        }
        model = reading.reader.split("/")[-1]
        how = "OCR in the browser" if text_source == "ocr" else "its text"
        read_from = known.get("read_from", "its link")
        if flags:
            codes = ", ".join(sorted({f["code"] for f in flags}))
            summary = (f"{_plural(len(flags), 'difference')} ({codes}); read from {read_from} "
                       f"({how}) by {model}")  # fmt: skip
        else:
            summary = f"Agrees with the record; read from {read_from} ({how}) by {model}"
        self._done(run, doc_type, finding, "warning" if flags else "done", summary)

    # --- step 3: the card ------------------------------------------------------------------

    def finish(self, run: dict) -> None:
        work = run["work"]
        entry = published_entry(work["record"])
        # The AI's findings travel with the record; only those an administrator marks as holding
        # up are published (publish_project).
        entry["record"]["ai_review"] = (work.get("review") or {}).get("findings", [])
        entry["record"]["satellite"] = work.get("satellite")
        documents = [work["documents"][d] for d in DOC_TYPES if d in work.get("documents", {})]
        self.record(run, "Prepare the card", "done",
                    "Draft ready: review it, then publish it to the map", {"band": entry["row"]["band"]})  # fmt: skip
        self.db.rpc(
            "finish_run",
            {"p_run_id": run["run_id"], "p_draft": _json({"entry": entry, "documents": documents}),
             "p_error": None},
        )  # fmt: skip


def _changes(published: dict, card: dict) -> list[str]:
    def same(a, b) -> bool:
        if isinstance(a, int | float) and isinstance(b, int | float):
            return abs(float(a) - float(b)) < 0.005
        return a == b

    return [f for f in COMPARED if not same(published.get(f), card.get(f))]


def add_run_routes(app: FastAPI, db: Supabase) -> None:
    runner = Runner(db)
    app.state.runner = runner  # tests swap in a stand-in AI model and fetcher

    def guarded(run: dict, action) -> dict:
        try:
            action()
        except HTTPException:
            raise
        except Exception as error:  # noqa: BLE001 (the run stops with its reason; the API goes on)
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

    @app.post("/staff/runs/{run_id}/satellite")
    def satellite_step(run_id: int, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        if runner.next_step(run) != {"step": "satellite"}:
            raise HTTPException(409, "That isn't the run's next step.")
        return guarded(run, lambda: runner.satellite(run))

    @app.post("/staff/runs/{run_id}/documents/{doc_type}")
    def document(run_id: int, doc_type: str, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        step = runner.next_step(run)
        if step != {"step": "document", "doc_type": doc_type}:
            raise HTTPException(409, "That isn't the run's next step.")
        return guarded(run, lambda: runner.document(run, doc_type))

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
        text = "\n".join(body.pages)
        if len(text.strip()) < 40:
            return guarded(run, lambda: runner._unreadable(
                run, doc_type, known, "no readable text, even by OCR", "Couldn't be read"))  # fmt: skip
        return guarded(run, lambda: runner.read(run, doc_type, text, "ocr", known))

    @app.post("/staff/runs/{run_id}/finish")
    def finish(run_id: int, request: Request) -> dict:
        staff_member(db, request, need="administrator")
        run = runner.load(run_id)
        if runner.next_step(run) != {"step": "finish"}:
            raise HTTPException(409, "The run has steps left.")
        try:
            runner.finish(run)
        except Exception as error:  # noqa: BLE001 (the run stops with its reason)
            runner.stop(run, f"{type(error).__name__}: {error}")
            return {"step": "stopped"}
        return {"step": "done"}
