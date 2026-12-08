"""Fold published projects into the map's files, from the admin screen's button and once a day
(A19, ADR 0081, ADR 0084).

The map's files were built once, on one computer, and sit on the site. A build reads what
administrators published since the last one from the `projects` table, rewrites only the pieces
of the files those projects touch (ghostwatch_core.mapbuild), and puts them in a public Storage
bucket with an `overlay.json` that lists them. The page reads each file from the build when it
has one and from the site otherwise, and reads live only what was published after the build began.
It also saves the point values it worked out as columns of `projects` and `project_sites`.
"""

import hmac
import json
import os
from collections.abc import Callable

import httpx
from fastapi import BackgroundTasks, FastAPI, HTTPException, Request
from ghostwatch_core.mapbuild import Change, apply, point_rows

from ghostwatch_api.auth import staff_member
from ghostwatch_api.supabase import Supabase, SupabaseError

OVERLAY = "overlay.json"
PAGE = 500
SAVE_PER_CALL = 200
DEFAULT_BASE = "https://www.ghostwatchph.workers.dev/data/latest"
TYPES = {
    ".json": "application/json",
    ".txt": "text/plain; charset=utf-8",
    ".bin": "application/octet-stream",
    ".gz": "application/gzip",
}


def bucket_of(db: Supabase) -> str:
    """The Storage bucket of this schema's build: tests and trying things out never touch the
    live site's."""
    return "map-test" if db.schema == "test" else "map"


def http_base(url: str | None = None) -> Callable[[str], bytes]:
    """Reads a file of the map's folder on the site."""
    configured = os.environ.get("GHOSTWATCH_DATA", "")
    base = (url or (configured if configured.startswith("http") else "") or DEFAULT_BASE).rstrip(
        "/"
    )

    def read(path: str) -> bytes:
        response = httpx.get(f"{base}/{path}", timeout=60, follow_redirects=True)
        if response.status_code == 404:
            raise FileNotFoundError(path)
        response.raise_for_status()
        return response.content

    return read


def read_overlay(db: Supabase) -> dict | None:
    """The last build's list of files and its time, or None when none has run."""
    try:
        return json.loads(db.download(bucket_of(db), OVERLAY))
    except SupabaseError:
        return None


def waiting(db: Supabase, overlay: dict | None) -> int:
    """How many published projects the last build has not folded in."""
    params = {"published_entry": "not.is.null"}
    if overlay:
        params["published_at"] = f"gt.{overlay['built_at']}"
    return db.count("projects", params)


def changes_since(db: Supabase, overlay: dict | None) -> list[Change]:
    """The projects published after the last build began, in position order."""
    params = {
        "select": "contract_id,position,published_entry,published_record",
        "published_entry": "not.is.null",
        "order": "position",
        "limit": str(PAGE),
    }
    if overlay:
        params["published_at"] = f"gt.{overlay['built_at']}"
    changes: list[Change] = []
    while True:
        rows = db.select("projects", {**params, "offset": str(len(changes))})
        changes += [
            Change(r["contract_id"], r["position"], r["published_entry"], r["published_record"])
            for r in rows
        ]
        if len(rows) < PAGE:
            return changes


def build(db: Supabase, base_read: Callable[[str], bytes], started_at: str) -> tuple[int, int]:
    """Fold what was published since the last build into the files. Returns (projects, files)."""
    bucket = bucket_of(db)
    overlay = read_overlay(db)
    changes = changes_since(db, overlay)
    if not changes:
        return 0, 0
    held = set(overlay["files"]) if overlay else set()

    def read(path: str) -> bytes:
        if path in held:
            return db.download(bucket, path)
        return base_read(path)

    out = apply(read, changes)
    for path, data in out.items():
        suffix = "." + path.rpartition(".")[2]
        db.upload(bucket, path, data, TYPES.get(suffix, "application/octet-stream"), upsert=True)
    projects, sites = point_rows(out, changes)
    for first in range(0, len(projects), SAVE_PER_CALL):
        batch = projects[first : first + SAVE_PER_CALL]
        wanted = {p["contract_id"] for p in batch}
        db.rpc(
            "save_point_values",
            {"p_projects": batch, "p_sites": [s for s in sites if s["contract_id"] in wanted]},
        )
    # The list goes last: a page reads the files the last build listed, never half of a new one.
    listed = {"built_at": started_at, "files": sorted(held | set(out))}
    db.upload(bucket, OVERLAY, json.dumps(listed).encode(), TYPES[".json"], upsert=True)
    return len(changes), len(out)


def run(db: Supabase, base_read: Callable[[str], bytes], build_id: int, started_at: str) -> None:
    """A build, as the button runs it: its row says how it ended."""
    try:
        changed, files = build(db, base_read, started_at)
    except Exception as error:  # noqa: BLE001  the row says what failed, for the admin screen
        db.rpc(
            "finish_map_build",
            {"p_id": build_id, "p_changed": None, "p_files": None, "p_error": str(error)[:500]},
        )
        return
    db.rpc(
        "finish_map_build",
        {"p_id": build_id, "p_changed": changed, "p_files": files, "p_error": None},
    )


def add_map_routes(app: FastAPI, db: Supabase) -> None:
    def begin(background: BackgroundTasks, actor: str | None) -> dict | None:
        """Starts a build after this answer: its row, or None when one is already running."""
        started = db.rpc("start_map_build", {"p_actor": actor})
        if not started:
            return None
        reader = getattr(app.state, "map_base_read", None) or http_base()
        background.add_task(run, db, reader, started["id"], started["started_at"])
        return started

    @app.get("/staff/map/build")
    def map_state(request: Request) -> dict:
        """What the last build did, and how many published projects wait for the next."""
        staff_member(db, request, need="administrator")
        overlay = read_overlay(db)
        latest = db.select("map_builds", {"order": "id.desc", "limit": "1"})
        return {
            "built_at": overlay["built_at"] if overlay else None,
            "waiting": waiting(db, overlay),
            "latest": latest[0] if latest else None,
        }

    @app.post("/staff/map/build", status_code=202)
    def start_build(request: Request, background: BackgroundTasks) -> dict:
        """Folds the published projects into the map's files (runs after this answer)."""
        me = staff_member(db, request, need="administrator")
        started = begin(background, me.user_id)
        if not started:
            raise HTTPException(409, "A build is already running.")
        return {"id": started["id"]}

    @app.post("/internal/map-build", status_code=202)
    def scheduled_build(request: Request, background: BackgroundTasks) -> dict:
        """The daily build, called by Supabase's scheduler with the shared secret. It starts a
        build only when a published project waits and none is running."""
        secret = os.environ.get("GHOSTWATCH_SCHEDULER_SECRET", "")
        given = request.headers.get("x-scheduler-secret", "")
        if not secret or not hmac.compare_digest(given.encode(), secret.encode()):
            raise HTTPException(403, "Not allowed.")
        if waiting(db, read_overlay(db)) == 0:
            return {"started": False, "why": "nothing waits"}
        started = begin(background, None)
        if not started:
            return {"started": False, "why": "a build is already running"}
        return {"started": True, "id": started["id"]}
