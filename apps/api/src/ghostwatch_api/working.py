"""Admin screen endpoints for importing, running, reviewing, and publishing projects (A17,
docs/specs/A17-import-run-publish.md). Administrators import, add, run, upload documents, and
publish; any staff member can look and set a red flag's status. Every action is audited by the
database function that performs it. Runs are driven by an administrator's open page (runs.py,
ADR 0031).
"""

import datetime as dt
import hashlib
import json
import uuid
from typing import Annotated, Literal

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from ghostwatch_core.dpwh import NotAProject, fingerprint, flatten
from pydantic import BaseModel, Field

from ghostwatch_api.auth import staff_member
from ghostwatch_api.supabase import Supabase

IMPORTS = "imports"
DOCUMENTS = "uploaded-documents"
MAX_IMPORT_BYTES = 1024 * 1024
MAX_IMPORT_FILES = 50
MAX_PDF_BYTES = 30 * 1024 * 1024
ContractId = Annotated[str, Field(pattern=r"^[A-Za-z0-9-]{1,40}$")]
DocType = Literal["contract_agreement", "notice_of_award", "notice_to_proceed", "advertisement"]


class ContractIds(BaseModel):
    contract_ids: list[ContractId] = Field(min_length=1, max_length=100)


class FactCheck(BaseModel):
    doc_type: DocType
    fact: str = Field(pattern=r"^[a-z_]{1,40}$")
    verdict: Literal["right", "wrong"]


class Review(BaseModel):
    flag_key: str = Field(min_length=1, max_length=200)
    status: Literal["new", "reviewed", "dismissed", "escalated"]
    note: str | None = Field(default=None, max_length=1000)


def _ids(body: ContractIds) -> list[str]:
    return sorted({i.upper() for i in body.contract_ids})


def add_working_routes(app: FastAPI, db: Supabase) -> None:
    @app.get("/staff/projects")
    def working_set(request: Request) -> dict:
        staff_member(db, request)
        return db.rpc("working_set", {})

    @app.post("/staff/projects/import")
    def import_files(request: Request, file: Annotated[list[UploadFile], File()]) -> list:
        """Each file saved from DPWH's API: kept unchanged, flattened, compared (spec 1)."""
        me = staff_member(db, request, need="administrator")
        if len(file) > MAX_IMPORT_FILES:
            raise HTTPException(422, f"Import at most {MAX_IMPORT_FILES} files at a time.")
        results = []
        day = dt.datetime.now(dt.UTC).date().isoformat()
        for upload in file:
            name = upload.filename or "file"
            data = upload.file.read(MAX_IMPORT_BYTES + 1)
            if len(data) > MAX_IMPORT_BYTES:
                results.append({"file": name, "error": "Larger than 1 MB: not one project."})
                continue
            try:
                record = flatten(json.loads(data.decode("utf-8-sig")))
            except (UnicodeDecodeError, json.JSONDecodeError):
                results.append({"file": name, "error": "Not a JSON file."})
                continue
            except NotAProject as error:
                results.append({"file": name, "error": f"Not a DPWH project: {error}."})
                continue
            contract_id = record["contractId"].upper()
            record["contractId"] = contract_id
            sha256 = hashlib.sha256(data).hexdigest()
            path = f"{db.schema}/{day}/{contract_id}-{sha256[:12]}-{uuid.uuid4().hex[:8]}.json"
            db.upload(IMPORTS, path, data, "application/json")
            found = db.rpc(
                "import_project",
                {
                    "p_actor": me.user_id,
                    "p_contract_id": contract_id,
                    "p_storage_path": path,
                    "p_sha256": sha256,
                    "p_record": record,
                    "p_fingerprint": fingerprint(record),
                },
            )
            results.append({"file": name, **found})
        return results

    @app.post("/staff/projects/add")
    def add_current(body: ContractIds, request: Request) -> dict:
        """Projects already on the map join the working set (spec 2)."""
        me = staff_member(db, request, need="administrator")
        return db.rpc("add_current_projects", {"p_actor": me.user_id, "p_ids": _ids(body)})

    @app.post("/staff/projects/run")
    def run(body: ContractIds, request: Request) -> dict:
        """Queue the ticked projects; an administrator's open page runs them (spec 4)."""
        me = staff_member(db, request, need="administrator")
        queued = db.rpc("queue_runs", {"p_actor": me.user_id, "p_ids": _ids(body)})
        return {"queued": queued}

    @app.get("/staff/projects/{contract_id}")
    def working_project(contract_id: str, request: Request) -> dict:
        """The project's latest run with its trail, its draft, and the red flags' reviews."""
        staff_member(db, request)
        found = db.rpc("working_project", {"p_contract_id": contract_id.upper()})
        if not found:
            raise HTTPException(404, "This project isn’t in the working set.")
        return found

    @app.post("/staff/projects/{contract_id}/documents/{doc_type}")
    def upload_document(
        contract_id: str,
        doc_type: DocType,
        request: Request,
        file: Annotated[UploadFile, File()],
    ) -> dict:
        """A PDF the admin opened in their own browser, for a link on a bot-protected host."""
        me = staff_member(db, request, need="administrator")
        contract_id = contract_id.upper()
        if not db.rpc("working_project", {"p_contract_id": contract_id}):
            raise HTTPException(404, "This project isn’t in the working set.")
        data = file.file.read(MAX_PDF_BYTES + 1)
        if len(data) > MAX_PDF_BYTES:
            raise HTTPException(422, "The PDF is larger than 30 MB.")
        if not data.startswith(b"%PDF"):
            raise HTTPException(422, "That file isn’t a PDF.")
        sha256 = hashlib.sha256(data).hexdigest()
        path = f"{db.schema}/{contract_id}/{doc_type}-{sha256[:12]}.pdf"
        db.upload(DOCUMENTS, path, data, "application/pdf", upsert=True)
        db.rpc(
            "upload_document",
            {
                "p_actor": me.user_id,
                "p_contract_id": contract_id,
                "p_doc_type": doc_type,
                "p_storage_path": path,
                "p_sha256": sha256,
            },
        )
        return {"doc_type": doc_type, "sha256": sha256}

    @app.post("/staff/projects/{contract_id}/reviews")
    def review(contract_id: str, body: Review, request: Request) -> dict:
        """A red flag's status, set by any staff member (spec 6)."""
        me = staff_member(db, request)
        db.rpc(
            "review_flag",
            {
                "p_actor": me.user_id,
                "p_contract_id": contract_id.upper(),
                "p_flag_key": body.flag_key,
                "p_status": body.status,
                "p_note": (body.note or "").strip(),
            },
        )
        return {"flag_key": body.flag_key, "status": body.status}

    @app.post("/staff/projects/{contract_id}/facts")
    def check_fact(contract_id: str, body: FactCheck, request: Request) -> dict:
        """A fact the AI read, marked right or wrong by any staff member (A11 part)."""
        me = staff_member(db, request)
        db.rpc(
            "check_fact",
            {
                "p_actor": me.user_id,
                "p_contract_id": contract_id.upper(),
                "p_doc_type": body.doc_type,
                "p_fact": body.fact,
                "p_verdict": body.verdict,
            },
        )
        return {"fact": body.fact, "verdict": body.verdict}

    @app.get("/staff/evaluation")
    def evaluation(request: Request) -> dict:
        """The counts behind the Evaluation tab: facts checked, red flags reviewed, documents."""
        staff_member(db, request)
        return db.rpc("evaluation_summary", {})

    @app.post("/staff/projects/{contract_id}/publish")
    def publish(contract_id: str, request: Request) -> dict:
        """The draft goes public: the map, the table, the card, the document check (spec 7)."""
        me = staff_member(db, request, need="administrator")
        done = db.rpc(
            "publish_project", {"p_actor": me.user_id, "p_contract_id": contract_id.upper()}
        )
        if not done:
            raise HTTPException(409, "There is no finished draft to publish.")
        return {"status": "published"}
