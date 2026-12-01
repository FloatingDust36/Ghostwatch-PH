"""Fetching from DPWH, one button (ADRs 0053, 0054; A17 spec item 1).

The administrator's open page reads the project list through the site's Worker
(`apps/web/worker/index.js`, which asks DPWH politely and stops at any check) and sends each page's
contract IDs; it fetches each project's record the same way and sends it here, where it is compared
with the map's data: only a record that is new or changed joins the Import Project list, with what
changed. The page gets a fetch key when the fetch starts; the key works for one fetch, for 12
hours, and only on these endpoints and the Worker. This server never asks DPWH for anything.
"""

import datetime as dt
import hashlib
import json
import logging
import secrets
from typing import Annotated, Any

from fastapi import FastAPI, Header, HTTPException, Request, Response
from ghostwatch_core.dpwh import (
    CONTRACT_ID,
    NotAProject,
    comparable,
    fingerprint,
    flatten,
    summary_fingerprint,
)
from pydantic import BaseModel, Field

from ghostwatch_api.auth import staff_member
from ghostwatch_api.projects import projects
from ghostwatch_api.runs import map_record, source_record
from ghostwatch_api.supabase import Supabase, SupabaseError
from ghostwatch_api.working import MAX_IMPORT_BYTES, import_answer

log = logging.getLogger(__name__)
KEY_LIFE = dt.timedelta(hours=12)
KEPT_STATES = {"queued", "running", "draft", "published"}
MAX_PAGE = 1000  # summaries in one list page


class Page(BaseModel):
    page: int = Field(ge=1)
    total_pages: int = Field(ge=0)
    total_projects: int = Field(ge=0)
    projects: list[dict[str, Any]] = Field(max_length=MAX_PAGE)


class Record(BaseModel):
    summary: dict[str, Any]
    # DPWH's answer as received, unchanged (its `{"status", "code", "data"}` envelope).
    answer: str = Field(max_length=MAX_IMPORT_BYTES)
    # Where the page stands once this one is dealt with, kept so a fetch carries on from there
    # after a stop or a reload: the page, how many of its projects are done, and how many it holds.
    page: int = Field(default=0, ge=0)
    page_done: int = Field(default=0, ge=0)
    page_size: int = Field(default=0, ge=0, le=MAX_PAGE)


# What a record is compared on, against the map's data: (the raw column, the map's field, words).
COMPARED = (
    ("status", "status", "status"),
    ("progress", "progress", "progress"),
    ("budget", "budget", "budget"),
    ("awardAmount", "award_amount", "contract amount"),
    ("contractor", "contractor_raw", "contractor"),
    ("startDate", "start_date", "start date"),
    ("completionDate", "completion_date", "completion date"),
    ("contractEffectivityDate", "contract_effectivity_date", "effectivity date"),
    ("dateOfAward", "date_of_award", "award date"),
)  # fmt: skip


def _same(a: Any, b: Any) -> bool:
    if a in (None, "") and b in (None, ""):
        return True
    try:
        return abs(float(a) - float(b)) < 0.005
    except (TypeError, ValueError):
        return str(a)[:10].strip().lower() == str(b)[:10].strip().lower() or (
            str(a).strip().lower() == str(b).strip().lower()
        )


def _shown(value: Any) -> str:
    """A value as a person reads it in "what changed": numbers with separators, dates by day."""
    if value in (None, ""):
        return "none"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, int | float):
        return f"{value:,.2f}".removesuffix(".00")
    return str(value)[:10] if str(value)[:4].isdigit() and "-" in str(value)[:8] else str(value)


def what_changed(record: dict, comparison: str) -> list[str]:
    """In words, how a fetched record differs from the map's data: "status: Ongoing →
    Completed" for each compared field that moved (what the map has, then what DPWH has now)."""
    if comparison == "new":
        return ["New to the map"]
    on_map = map_record(record["contractId"].upper())
    if on_map is None:
        return ["New to the map"]
    named = [
        f"{label}: {_shown(on_map.get(field))} → {_shown(record.get(raw))}"
        for raw, field, label in COMPARED
        if not _same(record.get(raw), on_map.get(field))
    ]
    return named or ["Documents, bidders, or places: none of the compared fields differ"]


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

    @app.get("/staff/projects/{contract_id}/record")
    def fetched_record(contract_id: str, request: Request) -> Response:
        """The project's record as DPWH answered when it was fetched (written with indents so a
        person can read it; the copy in Storage is kept exactly as received)."""
        staff_member(db, request, need="administrator")
        contract_id = contract_id.upper()
        if not CONTRACT_ID.match(contract_id):
            raise HTTPException(422, "Not a contract ID.")
        listed = db.select(
            "working_projects", {"contract_id": f"eq.{contract_id}", "select": "import_id"}
        )
        kept = (
            db.select("imports", {"id": f"eq.{listed[0]['import_id']}", "select": "storage_path"})
            if listed and listed[0].get("import_id")
            else []
        )
        if not kept:
            raise HTTPException(404, "This project has no fetched record.")
        raw = db.download("imports", kept[0]["storage_path"])
        try:
            text = json.dumps(json.loads(raw), indent=2, ensure_ascii=False)
        except ValueError:
            text = raw.decode("utf-8", "replace")
        return Response(content=text, media_type="application/json; charset=utf-8")

    @app.get("/staff/projects/{contract_id}/comparison")
    def comparison(contract_id: str, request: Request) -> dict:
        """A fetched project's record beside the one the map was built from, each written the one
        way the fingerprint reads it: what a person sees when they ask what changed."""
        staff_member(db, request, need="administrator")
        contract_id = contract_id.upper()
        if not CONTRACT_ID.match(contract_id):
            raise HTTPException(422, "Not a contract ID.")
        rows = db.select(
            "working_projects", {"contract_id": f"eq.{contract_id}", "select": "record"}
        )
        if not rows or not rows[0].get("record"):
            raise HTTPException(404, "This project has no fetched record.")
        theirs = comparable(rows[0]["record"])
        original = source_record(contract_id)
        ours = comparable(original) if original else None
        return {
            "contract_id": contract_id,
            "on_map": ours is not None,
            "map": ours,
            "dpwh": theirs,
            "differs": [k for k in theirs if ours is not None and ours.get(k) != theirs[k]],
        }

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

    def checked_so_far(ids: list[str]) -> set[str]:
        """Which of these projects this fetch (with the stopped ones it carries on from, back to
        the last finished one) has already checked: a resumed page goes on, it doesn't start over."""
        finished = db.select(
            "fetches", {"select": "id", "stopped": "like.Done*", "order": "id.desc", "limit": "1"}
        )
        first = db.select(
            "fetches",
            {
                "select": "started_at",
                "id": f"gt.{finished[0]['id'] if finished else 0}",
                "order": "id.asc",
                "limit": "1",
            },
        )
        if not first:
            return set()
        seen: set[str] = set()
        for at in range(0, len(ids), 250):
            rows = db.select(
                "dpwh_summaries",
                {
                    "select": "contract_id",
                    "contract_id": f"in.({','.join(ids[at : at + 250])})",
                    "seen_at": f"gte.{first[0]['started_at']}",
                },
            )
            seen.update(row["contract_id"] for row in rows)
        return seen

    Key = Annotated[str | None, Header(alias="X-GhostWatch-Fetch-Key")]

    @app.get("/dpwh/fetch")
    def where(key: Key = None) -> dict:
        """The tool asks where its fetch got to, to carry on from there."""
        return fetch_of(key)

    @app.post("/dpwh/fetch/page")
    def page(body: Page, key: Key = None) -> dict:
        """One list page: the contract IDs on it whose records are still to be fetched (each fetch
        checks every project once; those a stopped fetch already checked are counted in `done`),
        and of those the ones likely to differ from the map's data (not in it, or with another
        status) to fetch first."""
        fetch = fetch_of(key)
        rows, summaries = [], {}
        for summary in body.projects:
            contract_id = str(summary.get("contractId") or "").upper()
            if CONTRACT_ID.match(contract_id):
                rows.append(
                    {"contract_id": contract_id, "fingerprint": summary_fingerprint(summary)}
                )
                summaries[contract_id] = summary
        db.rpc(
            "fetch_page",
            {
                "p_fetch": fetch["id"],
                "p_page": body.page,
                "p_total_pages": body.total_pages,
                "p_total_projects": body.total_projects,
                "p_rows": rows,
            },
        )
        done = checked_so_far(list(summaries))
        on_map = projects()
        likely = []
        for contract_id, summary in summaries.items():
            if contract_id in done:
                continue
            index = on_map.index.get(contract_id)
            status = str(summary.get("status") or "")
            if index is None or on_map.statuses[index].lower() != status.lower():
                likely.append(contract_id)
        return {
            "fetch": [c for c in summaries if c not in done],
            "likely": likely,
            "done": len(done),
        }

    @app.post("/dpwh/fetch/record")
    def record(body: Record, key: Key = None) -> dict:
        """One project's record, as DPWH answered: only a new or changed one joins the list."""
        fetch = fetch_of(key)
        contract_id = str(body.summary.get("contractId") or "").upper()
        if not CONTRACT_ID.match(contract_id):
            raise HTTPException(422, "The summary has no contract ID.")
        try:
            flat = flatten(json.loads(body.answer))
        except (ValueError, NotAProject) as error:
            raise HTTPException(422, f"Not a DPWH project answer: {error}") from error
        if str(flat["contractId"]).upper() != contract_id:
            raise HTTPException(422, "The record is for another project than its summary.")
        flat["contractId"] = contract_id
        verdict = db.rpc(
            "judge_record", {"p_contract_id": contract_id, "p_fingerprint": fingerprint(flat)}
        )
        result: dict = {"contract_id": contract_id, "comparison": verdict, "changes": []}
        # A project already being run, in review, or published is left as it is: fetching it
        # again must not send it back to "ready".
        held = (
            db.select("working_projects", {"contract_id": f"eq.{contract_id}", "select": "state"})
            if verdict != "unchanged"
            else []
        )
        if held and held[0]["state"] in KEPT_STATES:
            verdict = "unchanged"
            result = {"contract_id": contract_id, "comparison": verdict, "changes": [],
                      "kept": held[0]["state"]}  # fmt: skip
        elif verdict != "unchanged":
            changes = what_changed(flat, verdict)
            result = import_answer(
                db, fetch["started_by"], f"{contract_id}.json", body.answer.encode("utf-8"),
                changes=changes,
            )  # fmt: skip
            if "error" in result:
                raise HTTPException(422, result["error"])
            result["changes"] = changes
        db.rpc(
            "fetch_checked",
            {
                "p_fetch": fetch["id"],
                "p_contract_id": contract_id,
                "p_fingerprint": summary_fingerprint(body.summary),
                "p_comparison": verdict,
            },
        )
        if body.page:
            try:
                db.update(
                    "fetches",
                    {"id": f"eq.{fetch['id']}"},
                    {"page": body.page, "page_done": body.page_done, "page_size": body.page_size},
                )
            except SupabaseError:
                log.warning("The page's progress wasn't saved", exc_info=True)
        return result

    @app.post("/dpwh/fetch/stop")
    def stop(body: Stop, key: Key = None) -> dict:
        """Why the tool stopped (a check, the end of the list, or stopped by hand)."""
        fetch = fetch_of(key)
        db.rpc("fetch_stopped", {"p_fetch": fetch["id"], "p_reason": body.reason})
        return {"stopped": body.reason}
