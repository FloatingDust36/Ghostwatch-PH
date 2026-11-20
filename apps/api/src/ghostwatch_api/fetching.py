"""Fetching from DPWH in an administrator's own browser (ADR 0050; A17 spec item 1).

The administrator starts a fetch here and gets a key; a tool on DPWH's API page (a bookmark,
`apps/web/public/tools/dpwh-fetch.js`) reads the project list politely, sends each page's summaries,
fetches whole the projects this says are new or changed, and sends each in. The key is the only
way in for the tool: it works for one fetch, for 12 hours, and only here. GhostWatch's server never
asks DPWH for anything.
"""

import datetime as dt
import hashlib
import secrets
from typing import Annotated, Any

from fastapi import FastAPI, Header, HTTPException, Request
from ghostwatch_core.dpwh import CONTRACT_ID, summary_fingerprint
from pydantic import BaseModel, Field

from ghostwatch_api.auth import staff_member
from ghostwatch_api.supabase import Supabase
from ghostwatch_api.working import MAX_IMPORT_BYTES, import_answer

KEY_LIFE = dt.timedelta(hours=12)
MAX_PAGE = 500  # summaries in one list page


class Page(BaseModel):
    page: int = Field(ge=1)
    total_pages: int = Field(ge=0)
    total_projects: int = Field(ge=0)
    projects: list[dict[str, Any]] = Field(max_length=MAX_PAGE)


class Record(BaseModel):
    summary: dict[str, Any]
    # DPWH's answer as received, unchanged (its `{"status", "code", "data"}` envelope).
    answer: str = Field(max_length=MAX_IMPORT_BYTES)


class Stop(BaseModel):
    reason: str = Field(min_length=1, max_length=300)


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()


def add_fetch_routes(app: FastAPI, db: Supabase) -> None:
    def fetch_of(key: str | None) -> dict:
        found = db.rpc("fetch_for_key", {"p_key_hash": _hash(key)}) if key else None
        if not found:
            raise HTTPException(
                401, "This fetch key doesn’t work: start a new fetch on the Import Project tab."
            )
        return found

    @app.post("/staff/dpwh/fetches")
    def start(request: Request) -> dict:
        """A new fetch and its key, shown once (only its hash is kept)."""
        me = staff_member(db, request, need="administrator")
        key = secrets.token_urlsafe(24)
        expires = dt.datetime.now(dt.UTC) + KEY_LIFE
        fetch_id = db.rpc(
            "start_fetch",
            {"p_actor": me.user_id, "p_key_hash": _hash(key), "p_expires_at": expires.isoformat()},
        )
        return {"fetch_id": fetch_id, "key": key, "expires_at": expires.isoformat()}

    @app.get("/staff/dpwh/fetches/latest")
    def latest(request: Request) -> dict | None:
        staff_member(db, request, need="administrator")
        return db.rpc("latest_fetch", {})

    Key = Annotated[str | None, Header(alias="X-GhostWatch-Fetch-Key")]

    @app.get("/dpwh/fetch")
    def where(key: Key = None) -> dict:
        """The tool asks where its fetch got to, to carry on from there."""
        return fetch_of(key)

    @app.post("/dpwh/fetch/page")
    def page(body: Page, key: Key = None) -> dict:
        """One list page: the contract IDs to fetch whole (new or changed)."""
        fetch = fetch_of(key)
        rows = []
        for summary in body.projects:
            contract_id = str(summary.get("contractId") or "").upper()
            if CONTRACT_ID.match(contract_id):
                rows.append(
                    {"contract_id": contract_id, "fingerprint": summary_fingerprint(summary)}
                )
        found = db.rpc(
            "fetch_page",
            {
                "p_fetch": fetch["id"],
                "p_page": body.page,
                "p_total_pages": body.total_pages,
                "p_total_projects": body.total_projects,
                "p_rows": rows,
            },
        )
        return {"fetch": [*found["new"], *found["changed"]], **found}

    @app.post("/dpwh/fetch/record")
    def record(body: Record, key: Key = None) -> dict:
        """One project fetched whole: imported as a saved file would be."""
        fetch = fetch_of(key)
        contract_id = str(body.summary.get("contractId") or "").upper()
        if not CONTRACT_ID.match(contract_id):
            raise HTTPException(422, "The summary has no contract ID.")
        result = import_answer(
            db, fetch["started_by"], f"{contract_id}.json", body.answer.encode("utf-8")
        )
        if "error" in result:
            raise HTTPException(422, result["error"])
        if result["contract_id"] != contract_id:
            raise HTTPException(422, "The record is for another project than its summary.")
        db.rpc(
            "fetch_imported",
            {
                "p_fetch": fetch["id"],
                "p_contract_id": contract_id,
                "p_fingerprint": summary_fingerprint(body.summary),
            },
        )
        return result

    @app.post("/dpwh/fetch/stop")
    def stop(body: Stop, key: Key = None) -> dict:
        """Why the tool stopped (a check, the end of the list, or stopped by hand)."""
        fetch = fetch_of(key)
        db.rpc("fetch_stopped", {"p_fetch": fetch["id"], "p_reason": body.reason})
        return {"stopped": body.reason}
