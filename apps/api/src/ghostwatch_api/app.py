"""The GhostWatch PH API.

uv run --package ghostwatch-api uvicorn ghostwatch_api.app:create_app --factory --host 127.0.0.1 --port 8000
"""

import os
import uuid
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from ghostwatch_api import codes, photos
from ghostwatch_api.applications import add_application_routes
from ghostwatch_api.copies import add_copy_routes
from ghostwatch_api.errors import add_error_routes
from ghostwatch_api.fetching import add_fetch_routes
from ghostwatch_api.ghost import add_ghost_routes
from ghostwatch_api.map_build import add_map_routes
from ghostwatch_api.matching import match
from ghostwatch_api.projects import projects
from ghostwatch_api.runs import add_run_routes
from ghostwatch_api.settings import settings
from ghostwatch_api.staff import add_staff_routes
from ghostwatch_api.supabase import Supabase, SupabaseError
from ghostwatch_api.working import add_working_routes

ORIGINALS = "report-originals"
DPWH_PAGE = "https://api.transparency.dpwh.gov.ph"
# Reports are about Philippine public works: a pin far outside the country is a mistake. The same
# box as the web app's "my location" area (apps/web/src/map/view.ts MAX_BOUNDS).
WEST, SOUTH, EAST, NORTH = 109.0, -1.0, 135.0, 26.0
TOO_MANY = "This network has sent many reports recently. Please try again later."
# A browser keeps up to 50 codes (apps/web/src/state/myReports.ts).
MOST_CODES = 50


class TrackCodes(BaseModel):
    codes: list[str] = Field(max_length=MOST_CODES)


def site_origins() -> list[str]:
    """The deployed site's addresses (GHOSTWATCH_SITE_ORIGINS, comma-separated)."""
    configured = os.environ.get("GHOSTWATCH_SITE_ORIGINS", "")
    return [o.strip().rstrip("/") for o in configured.split(",") if o.strip()]


def create_app(supabase: Supabase | None = None) -> FastAPI:
    app = FastAPI(title="GhostWatch PH API", docs_url=None, redoc_url=None)
    app.add_middleware(
        CORSMiddleware,
        # DPWH's API page, where an administrator runs the fetch tool: it reaches only
        # the /dpwh/fetch endpoints, with a fetch key.
        allow_origins=[
            "http://127.0.0.1:5173",
            "http://localhost:5173",
            DPWH_PAGE,
            *site_origins(),
        ],
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type", "X-GhostWatch-Fetch-Key"],
    )
    # GHOSTWATCH_DB_SCHEMA=test points a local API at the test schema, to try the pages without
    # writing real reports.
    db = supabase or Supabase(settings(), schema=os.environ.get("GHOSTWATCH_DB_SCHEMA", "public"))
    pepper = settings().code_pepper

    @app.exception_handler(SupabaseError)
    def supabase_failed(request: Request, error: SupabaseError) -> JSONResponse:
        return JSONResponse({"detail": "The service is having trouble. Please try again."}, 502)

    add_staff_routes(app, db)
    add_application_routes(app, db, pepper)
    add_working_routes(app, db)
    add_fetch_routes(app, db)
    add_run_routes(app, db)
    add_ghost_routes(app, db)
    add_map_routes(app, db)
    add_copy_routes(app, db)
    add_error_routes(app, db)

    @app.get("/health")
    def health() -> dict:
        return {"ok": True}

    @app.post("/reports", status_code=201)
    def send_report(
        request: Request,
        body: Annotated[str, Form()],
        latitude: Annotated[float, Form()],
        longitude: Annotated[float, Form()],
        place_name: Annotated[str | None, Form()] = None,
        contract_id: Annotated[str | None, Form(pattern=r"^[A-Za-z0-9-]{1,40}$")] = None,
        photo: Annotated[list[UploadFile] | None, File()] = None,
    ) -> dict:
        text = body.strip()
        if not 20 <= len(text) <= 4000:
            raise HTTPException(422, "Describe what you saw in 20 to 4,000 characters.")
        if not (WEST <= longitude <= EAST and SOUTH <= latitude <= NORTH):
            raise HTTPException(422, "The place must be in the Philippines.")
        sent = [upload.file.read() for upload in photo or []]
        if sum(len(data) for data in sent) > photos.MAX_TOTAL_BYTES:
            raise HTTPException(
                422, "These photos are too large together: send fewer or smaller ones."
            )

        source = codes.source_hash(pepper, request.client.host if request.client else "unknown")
        if not db.rpc("report_allowed", {"p_source_hash": source}):
            raise HTTPException(429, TOO_MANY)
        try:
            cleaned = [photos.clean(data) for data in sent]
        except photos.PhotoError as error:
            raise HTTPException(422, str(error)) from error

        # Photos go up first, under a fresh folder; the report row then points at them.
        folder = f"{db.schema}/{uuid.uuid4()}"
        stored: list[str] = []
        try:
            for position, picture in enumerate(cleaned, start=1):
                path = f"{folder}/{position}.{picture.extension}"
                db.upload(ORIGINALS, path, picture.data, picture.content_type)
                stored.append(path)
            code = codes.new_code()
            report_id = db.rpc(
                "submit_report",
                {
                    "p_code_hash": codes.code_hash(pepper, code),
                    "p_body": text,
                    "p_latitude": latitude,
                    "p_longitude": longitude,
                    "p_place_name": (place_name or "").strip()[:200] or None,
                    "p_contract_id": contract_id.upper() if contract_id else None,
                    "p_source_hash": source,
                    "p_photos": [
                        {"position": n, "storage_path": path, "content_type": p.content_type}
                        for n, (path, p) in enumerate(zip(stored, cleaned, strict=True), start=1)
                    ],
                },
            )
        except Exception:
            db.remove(ORIGINALS, stored)
            raise
        if report_id is None:  # over the limit by the time it was saved
            db.remove(ORIGINALS, stored)
            raise HTTPException(429, TOO_MANY)
        return {
            "code": code,
            "match": suggest_project(report_id, latitude, longitude, text, contract_id),
        }

    def suggest_project(
        report_id: int, latitude: float, longitude: float, text: str, contract_id: str | None
    ) -> dict | None:
        """Which project the report seems to be about, stored for the reviewer and told
        to the reporter. A failure here never loses the report: a reviewer then picks."""
        try:
            found = match(
                projects(), latitude, longitude, text, contract_id.upper() if contract_id else None
            )
            db.rpc(
                "record_match",
                {
                    "p_report_id": report_id,
                    "p_contract_id": found.contract_id,
                    "p_confidence": found.confidence,
                    "p_candidates": found.candidates_json(),
                },
            )
        except (OSError, ValueError, SupabaseError):
            return None
        if not found.contract_id:
            return None
        chosen = next(c for c in found.candidates if c.contract_id == found.contract_id)
        return {"contract_id": chosen.contract_id, "description": chosen.description}

    def tracked(code: str) -> dict | None:
        canonical = codes.normalize(code)
        found = canonical and db.rpc(
            "track_report", {"p_code_hash": codes.code_hash(pepper, canonical)}
        )
        return found or None

    @app.get("/track/{code}")
    def track(code: str) -> dict:
        found = tracked(code)
        if not found:
            raise HTTPException(404, "No report has this code. Check it and try again.")
        return found

    @app.post("/track")
    def track_several(body: TrackCodes) -> list[dict]:
        """The codes a browser keeps (My reports), each with its report or null if none has it."""
        hashes = {
            code: codes.code_hash(pepper, canonical)
            for code in body.codes
            if (canonical := codes.normalize(code))
        }
        found = (
            db.rpc("track_reports", {"p_code_hashes": sorted(set(hashes.values()))})
            if hashes
            else {}
        )
        return [{"code": code, "report": found.get(hashes.get(code, ""))} for code in body.codes]

    return app
