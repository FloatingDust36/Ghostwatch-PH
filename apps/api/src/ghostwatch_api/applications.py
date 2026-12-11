"""Applications to be a watcher (A23, ADR 0091): anyone applies and checks on it with a code; an
administrator approves (the usual invite, as a reviewer) or declines (with a reason, shown to
the applicant when they check their code).
An application is personal data: only administrators read it.
"""

from typing import Literal

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, Field

from ghostwatch_api import codes
from ghostwatch_api.auth import staff_member
from ghostwatch_api.staff import send_invite
from ghostwatch_api.supabase import Supabase

TOO_MANY = "This network has sent several applications today. Please try again tomorrow."
# What the applicant is told when declined.
DECLINE_REASONS = {
    "not_enough_detail": "We couldn’t tell enough from your application. You’re welcome to apply "
    "again and tell us a bit more.",
    "enough_watchers": "We aren’t adding more watchers right now.",
    "duplicate": "We already have another application from you.",
}
COLUMNS = "id,name,email,place,reason,status,decline_reason,created_at,decided_at"


class Application(BaseModel):
    name: str = Field(max_length=200)
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=200)
    place: str = Field(max_length=300)
    reason: str = Field(max_length=2000)


class Decline(BaseModel):
    reason: Literal["not_enough_detail", "enough_watchers", "duplicate", "own"]
    # The administrator's own words, for "own".
    text: str | None = Field(default=None, max_length=300)

    def told(self) -> str:
        """What the applicant is told."""
        if self.reason != "own":
            return DECLINE_REASONS[self.reason]
        own = (self.text or "").strip()
        if len(own) < 10:
            raise HTTPException(422, "Write the reason in at least 10 characters.")
        return own


def add_application_routes(app: FastAPI, db: Supabase, pepper: bytes) -> None:
    @app.post("/watcher-applications", status_code=201)
    def apply(request: Request, application: Application) -> dict:
        name = " ".join(application.name.split())
        place = " ".join(application.place.split())
        reason = application.reason.strip()
        if not 2 <= len(name) <= 100:
            raise HTTPException(422, "Write your name.")
        if not 2 <= len(place) <= 120:
            raise HTTPException(422, "Write your city or municipality.")
        if not 20 <= len(reason) <= 1000:
            raise HTTPException(422, "Say why you want to help, in 20 to 1,000 characters.")
        code = codes.new_code()
        saved = db.rpc(
            "apply_to_watch",
            {
                "p_code_hash": codes.code_hash(pepper, code),
                "p_name": name,
                "p_email": application.email.strip().lower(),
                "p_place": place,
                "p_reason": reason,
                "p_source_hash": codes.source_hash(
                    pepper, request.client.host if request.client else "unknown"
                ),
            },
        )
        if saved is None:
            raise HTTPException(429, TOO_MANY)
        return {"code": code}

    @app.get("/watcher-applications/{code}")
    def check(code: str) -> dict:
        canonical = codes.normalize(code)
        found = canonical and db.rpc(
            "track_application", {"p_code_hash": codes.code_hash(pepper, canonical)}
        )
        if not found:
            raise HTTPException(404, "No application has this code. Check it and try again.")
        return found

    @app.get("/staff/applications")
    def applications(request: Request) -> list:
        """The waiting ones first (oldest first), then the decided ones, newest first."""
        staff_member(db, request, need="administrator")
        waiting = db.select(
            "watcher_applications",
            {"select": COLUMNS, "status": "eq.received", "order": "created_at.asc"},
        )
        decided = db.select(
            "watcher_applications",
            {
                "select": COLUMNS,
                "status": "neq.received",
                "order": "decided_at.desc",
                "limit": "100",
            },
        )
        return waiting + decided

    def waiting_application(application_id: int) -> dict:
        found = db.select("watcher_applications", {"select": COLUMNS, "id": f"eq.{application_id}"})
        if not found:
            raise HTTPException(404, "No application with this number.")
        if found[0]["status"] != "received":
            raise HTTPException(409, "This application already has a decision.")
        return found[0]

    @app.post("/staff/applications/{application_id}/approve")
    def approve(application_id: int, request: Request) -> dict:
        """Invite the applicant by email as a reviewer (ADR 0037)."""
        me = staff_member(db, request, need="administrator")
        email = waiting_application(application_id)["email"]
        if any(m["email"] == email for m in db.rpc("list_staff", {})):
            raise HTTPException(409, "This email is already on the team.")
        try:
            sent = send_invite(db, email)
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        db.rpc(
            "set_staff",
            {
                "p_actor": me.user_id,
                "p_user_id": sent["user_id"],
                "p_email": email,
                "p_role": "reviewer",
                "p_active": True,
            },
        )
        db.rpc(
            "decide_application",
            {
                "p_actor": me.user_id,
                "p_id": application_id,
                "p_approve": True,
                "p_reason": None,
            },
        )
        return sent

    @app.post("/staff/applications/{application_id}/decline")
    def decline(application_id: int, decision: Decline, request: Request) -> dict:
        """Decline with a reason, which the applicant reads when they check their code."""
        me = staff_member(db, request, need="administrator")
        told = decision.told()
        waiting_application(application_id)
        done = db.rpc(
            "decide_application",
            {
                "p_actor": me.user_id,
                "p_id": application_id,
                "p_approve": False,
                "p_reason": told,
            },
        )
        if not done:
            raise HTTPException(409, "This application already has a decision.")
        return {"status": "declined"}
