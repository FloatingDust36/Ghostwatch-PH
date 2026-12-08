"""A published finding keeps the document it rests on (A19, ADR 0079 decision 9, ADR 0082).

When a project is published, each document with an accepted finding is copied into Storage: one
copy for each document, replaced when a newer one is published, and dropped when no finding of it
is published any more. The public page shows the finding's page from the copy, with its passage
marked. Once Storage is 80% full no copy is made: the finding keeps its link, page, quote and the
file's SHA-256, and the admin screen says so.
"""

import hashlib
import tempfile
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from ghostwatch_core.documents.sources import DOC_TYPES
from ghostwatch_core.documents.text import Unreadable, page_picture
from ghostwatch_core.dpwh import CONTRACT_ID

from ghostwatch_api.auth import staff_member
from ghostwatch_api.supabase import Supabase, SupabaseError

BUCKET = "document-copies"
# Supabase's free Storage, and how full it may get before copies stop.
LIMIT = 1_000_000_000
FULL = 0.8


def storage_state(db: Supabase) -> dict:
    used = int(db.rpc("storage_used", {}))
    return {"used": used, "limit": LIMIT, "full": used >= FULL * LIMIT, "share": used / LIMIT}


def copy_documents(db: Supabase, runner, contract_id: str) -> dict:
    """Copy the documents the project's published findings rest on. A document that cannot be
    fetched again, or that no longer matches what was reviewed, is not copied: its finding keeps
    its link. Returns what was copied and what was left to its link."""
    findings = db.select(
        "document_findings",
        {"contract_id": f"eq.{contract_id}", "select": "doc_type,sha256,red_flags"},
    )
    wanted = [f for f in findings if f.get("red_flags")]
    gone = db.rpc(
        "drop_document_copies",
        {"p_contract_id": contract_id, "p_keep": [f["doc_type"] for f in wanted]},
    )
    db.remove(BUCKET, gone)
    copied: list[str] = []
    link_only: list[str] = []
    for finding in wanted:
        doc_type = finding["doc_type"]
        if storage_state(db)["full"]:
            link_only.append(doc_type)
            continue
        try:
            path, _ = runner.draft_file(contract_id, doc_type)
            data = path.read_bytes()
        except (HTTPException, OSError):
            link_only.append(doc_type)
            continue
        sha256 = hashlib.sha256(data).hexdigest()
        if sha256 != finding["sha256"]:
            link_only.append(doc_type)
            continue
        stored = f"{contract_id}/{doc_type}.pdf"
        db.upload(BUCKET, stored, data, "application/pdf", upsert=True)
        db.rpc(
            "save_document_copy",
            {
                "p_contract_id": contract_id,
                "p_doc_type": doc_type,
                "p_path": stored,
                "p_sha256": sha256,
                "p_bytes": len(data),
            },
        )
        copied.append(doc_type)
    return {"copied": copied, "link_only": link_only}


@lru_cache(maxsize=64)
def _page(pdf: bytes, index: int) -> bytes:
    from ghostwatch_api.runs import _jpeg  # the one place page pictures are made

    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder) / "copy.pdf"
        path.write_bytes(pdf)
        return _jpeg(page_picture(path, index))


def add_copy_routes(app: FastAPI, db: Supabase) -> None:
    @app.get("/staff/storage")
    def storage(request: Request) -> dict:
        """How full Storage is, for the admin screen."""
        staff_member(db, request, need="administrator")
        return storage_state(db)

    @app.get("/documents/{contract_id}/{doc_type}/pages/{index}")
    def copy_page(contract_id: str, doc_type: str, index: int) -> Response:
        """A page of a document copy kept with a published finding, as a picture (public: the
        documents are DPWH's, and only those with an accepted finding are kept)."""
        contract_id = contract_id.upper()
        if doc_type not in DOC_TYPES or not CONTRACT_ID.match(contract_id) or index < 0:
            raise HTTPException(404, "No such page.")
        rows = db.select(
            "document_copies",
            {"contract_id": f"eq.{contract_id}", "doc_type": f"eq.{doc_type}", "select": "sha256"},
        )
        if not rows:
            raise HTTPException(404, "No copy of this document is kept.")
        try:
            data = db.download(BUCKET, f"{contract_id}/{doc_type}.pdf")
            picture = _page(data, index)
        except (SupabaseError, Unreadable) as error:
            raise HTTPException(404, "The page isn't available.") from error
        return Response(
            picture,
            media_type="image/jpeg",
            headers={
                "Cache-Control": "public, max-age=86400, immutable",
                "ETag": rows[0]["sha256"],
            },
        )
