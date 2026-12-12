"""Admin screen endpoints for importing, running, reviewing, and publishing projects (A17,
docs/specs/A17-import-run-publish.md). Administrators run, upload documents, review,
and publish projects (fetched by the browser tool: fetching.py). Every action is audited by the
database function that performs it. Runs are driven by an administrator's open page (runs.py,
ADR 0031).
"""

import datetime as dt
import hashlib
import json
import uuid
from typing import Annotated, Literal

from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from ghostwatch_core.documents.bundle import MAX_UPLOAD_BYTES, BadUpload, pdf_from_uploads
from ghostwatch_core.dpwh import CONTRACT_ID, NotAProject, fingerprint, flatten
from pydantic import BaseModel, Field

from ghostwatch_api.auth import staff_member
from ghostwatch_api.copies import copy_documents
from ghostwatch_api.supabase import Supabase, SupabaseError

IMPORTS = "imports"
DOCUMENTS = "uploaded-documents"
MAX_IMPORT_BYTES = 1024 * 1024
MAX_IMPORT_FILES = 50
ContractId = Annotated[str, Field(pattern=r"^[A-Za-z0-9-]{1,40}$")]
DocType = Literal["contract_agreement", "notice_of_award", "notice_to_proceed", "advertisement"]


class ContractIds(BaseModel):
    contract_ids: list[ContractId] = Field(min_length=1, max_length=100)


class Review(BaseModel):
    flag_key: str = Field(min_length=1, max_length=200)
    status: Literal["new", "accepted", "dismissed"]


def _review_keys(draft: dict | None) -> list[str]:
    """What a person marks in a draft, keyed as the review screen keys it: the AI's findings in
    the documents, on the record, and in the photos. The red flags come from fixed rules
    and are not marked (ADR 0068)."""
    draft = draft or {}
    record = (draft.get("entry") or {}).get("record") or {}

    keys: list[str] = []
    for document in draft.get("documents") or []:
        if document.get("status") == "not_fetched":
            continue
        keys.extend(f["key"] for f in document.get("red_flags") or [] if f.get("key"))
    photos = record.get("photo_review") or {}
    keys.extend(f["key"] for f in photos.get("findings") or [] if f.get("key"))
    keys.extend(f["key"] for f in record.get("ai_review") or [] if f.get("key"))
    return keys


def pending_reviews(db: Supabase, contract_ids: list[str]) -> dict[str, int]:
    """For drafts: how many of the things a person marks are still unmarked (a draft with none
    left is ready to publish)."""
    if not contract_ids:
        return {}
    listed = ",".join(contract_ids)  # contract IDs are letters, digits and dashes only
    drafts = db.select(
        "project_work", {"contract_id": f"in.({listed})", "select": "contract_id,draft"}
    )
    marked = db.select(
        "flag_reviews",
        {"contract_id": f"in.({listed})", "select": "contract_id,flag_key,status"},
    )
    done = {(r["contract_id"], r["flag_key"]) for r in marked if r["status"] != "new"}
    return {
        d["contract_id"]: sum(
            1 for key in _review_keys(d["draft"]) if (d["contract_id"], key) not in done
        )
        for d in drafts
    }


def _ids(body: ContractIds) -> list[str]:
    return sorted({i.upper() for i in body.contract_ids})


def import_answer(
    db: Supabase, actor: str, name: str, data: bytes, changes: list[str] | None = None
) -> dict:
    """One project as DPWH's API answered it (a saved file, or fetched in an administrator's
    browser): kept unchanged, flattened, compared, and in the working set. A file that isn't one
    project comes back with the reason, under "error"."""
    if len(data) > MAX_IMPORT_BYTES:
        return {"file": name, "error": "Larger than 1 MB: not one project."}
    try:
        record = flatten(json.loads(data.decode("utf-8-sig")))
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {"file": name, "error": "Not a JSON file."}
    except NotAProject as error:
        return {"file": name, "error": f"Not a DPWH project: {error}."}
    contract_id = record["contractId"].upper()
    record["contractId"] = contract_id
    sha256 = hashlib.sha256(data).hexdigest()
    day = dt.datetime.now(dt.UTC).date().isoformat()
    path = f"{db.schema}/{day}/{contract_id}-{sha256[:12]}-{uuid.uuid4().hex[:8]}.json"
    db.upload(IMPORTS, path, data, "application/json")
    found = db.rpc(
        "import_project",
        {
            "p_actor": actor,
            "p_contract_id": contract_id,
            "p_storage_path": path,
            "p_sha256": sha256,
            "p_record": record,
            "p_fingerprint": fingerprint(record),
            "p_changes": changes or [],
        },
    )
    return {"file": name, **found}


def answer_behind(db: Supabase, contract_id: str) -> str | None:
    """DPWH's answer the draft was built from, exactly as received: public with the project when
    it is published (ADR 0077). None if no fetched answer is kept."""
    listed = db.select(
        "project_work", {"contract_id": f"eq.{contract_id}", "select": "import_id,draft"}
    )
    if not listed:
        return None
    built_from = (listed[0].get("draft") or {}).get("record_sha256")
    if built_from:
        which = {"contract_id": f"eq.{contract_id}", "sha256": f"eq.{built_from}"}
    elif listed[0].get("import_id"):  # a draft that doesn't say: the project's latest answer
        which = {"id": f"eq.{listed[0]['import_id']}"}
    else:
        return None
    kept = db.select("imports", which | {"select": "storage_path"})
    if not kept:
        return None
    return db.download(IMPORTS, kept[-1]["storage_path"]).decode("utf-8-sig")


def add_working_routes(app: FastAPI, db: Supabase) -> None:
    @app.get("/staff/projects")
    def working_set(request: Request) -> dict:
        staff_member(db, request, need="administrator")
        found = db.rpc("working_set", {})
        drafts = [p["contract_id"] for p in found["projects"] if p["state"] == "draft"]
        pending = pending_reviews(db, drafts)
        for p in found["projects"]:
            if p["state"] == "draft":
                p["pending"] = pending.get(p["contract_id"], 0)
        return found

    @app.post("/staff/projects/run")
    def run(body: ContractIds, request: Request) -> dict:
        """Queue the ticked projects; an administrator's open page runs them (spec 4)."""
        me = staff_member(db, request, need="administrator")
        queued = db.rpc("queue_runs", {"p_actor": me.user_id, "p_ids": _ids(body)})
        return {"queued": queued}

    @app.get("/staff/projects/{contract_id}")
    def working_project(contract_id: str, request: Request) -> dict:
        """The project's latest run with its trail, its draft, and the red flags' reviews."""
        staff_member(db, request, need="administrator")
        found = db.rpc("working_project", {"p_contract_id": contract_id.upper()})
        if not found:
            raise HTTPException(404, "This project isn’t in the working set.")
        return found

    @app.post("/staff/projects/{contract_id}/documents/{doc_type}")
    def upload_document(
        contract_id: str,
        doc_type: DocType,
        request: Request,
        file: Annotated[list[UploadFile], File()],
    ) -> dict:
        """What the admin saved from their own browser for a link on a host GhostWatch doesn't
        fetch from: a PDF, several PDFs, or a ZIP of PDFs, read as one document."""
        me = staff_member(db, request, need="administrator")
        contract_id = contract_id.upper()
        if not db.rpc("working_project", {"p_contract_id": contract_id}):
            raise HTTPException(404, "This project isn’t in the working set.")
        sent = [
            (upload.filename or "A file", upload.file.read(MAX_UPLOAD_BYTES + 1)) for upload in file
        ]
        try:
            data = pdf_from_uploads(sent)
        except BadUpload as error:
            raise HTTPException(422, str(error)) from error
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
        me = staff_member(db, request, need="administrator")
        db.rpc(
            "review_flag",
            {
                "p_actor": me.user_id,
                "p_contract_id": contract_id.upper(),
                "p_flag_key": body.flag_key,
                "p_status": body.status,
                "p_note": "",
            },
        )
        return {"flag_key": body.flag_key, "status": body.status}

    @app.post("/staff/projects/{contract_id}/publish")
    def publish(contract_id: str, request: Request) -> dict:
        """The draft goes public: the map, the table, the card, the document check (spec 7)."""
        me = staff_member(db, request, need="administrator")
        contract_id = contract_id.upper()
        if not CONTRACT_ID.match(contract_id):
            raise HTTPException(422, "Not a contract ID.")
        done = db.rpc(
            "publish_project",
            {
                "p_actor": me.user_id,
                "p_contract_id": contract_id,
                "p_record": answer_behind(db, contract_id),
            },
        )
        if not done:
            raise HTTPException(409, "There is no finished draft to publish.")
        # The documents its accepted findings rest on are kept (a copy that cannot be made does
        # not undo the publishing: the finding keeps its link).
        try:
            kept = copy_documents(db, request.app.state.runner, contract_id)
        except SupabaseError:
            kept = {"copied": [], "link_only": []}
        return {"status": "published", **kept}
