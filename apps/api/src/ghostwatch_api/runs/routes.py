"""The endpoints an administrator's open page drives a run with."""

import base64
from collections.abc import Callable
from typing import Annotated

from fastapi import FastAPI, HTTPException, Request, Response
from ghostwatch_core.documents.sources import DOC_TYPES
from ghostwatch_core.dpwh import CONTRACT_ID
from pydantic import BaseModel, Field, StringConstraints

from ghostwatch_api.auth import staff_member
from ghostwatch_api.runs.runner import Runner
from ghostwatch_api.supabase import Supabase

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
