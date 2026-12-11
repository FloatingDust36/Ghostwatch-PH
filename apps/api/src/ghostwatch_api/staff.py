"""Staff endpoints: the moderation queue, a report as sent, publish or not, staff management, and
the audit log. Spec: docs/specs/A12-B8-reports.md (4, 5, 7, 9). Every action is audited by the
database function that performs it.
"""

import datetime as dt
import os
import uuid
from typing import Annotated, Literal

from fastapi import FastAPI, HTTPException, Query, Request
from pydantic import BaseModel, Field

from ghostwatch_api.auth import Role, staff_member
from ghostwatch_api.supabase import EmailNotSent, Supabase

ORIGINALS = "report-originals"
PUBLISHED = "report-photos"
# Where an invited staff member lands to set their password (the web app's staff page).
# Invite and reset links work for 24 hours (Supabase Auth's email link setting, ADR 0037).
LINK_LIFE = dt.timedelta(hours=24)
STAFF_PAGE = os.environ.get("GHOSTWATCH_STAFF_URL", "http://127.0.0.1:5173/watchers")

# What the reporter is told when a report isn't published (spec 5).
REASONS = {
    "names_person": "It names or shows a private person.",
    "not_public_works": "It isn’t about a public works project.",
    "duplicate": "It repeats a report that was already sent.",
    "not_enough_detail": "It doesn’t have enough detail to check.",
}


# The audit log's filters (spec 7): each kind is the actions it shows.
AuditKind = Literal["everything", "reports", "projects", "team", "sign_ins"]
AUDIT_KINDS: dict[str, list[str]] = {
    "reports": ["open_report", "publish_report", "reject_report"],
    "projects": [
        "import_project",
        "start_fetch",
        "add_current_projects",  # no longer done; kept so older entries still show
        "queue_runs",
        "upload_document",
        "review_flag",
        "check_fact",  # no longer done; kept so older entries still show
        "publish_project",
    ],
    "team": [
        "set_staff",
        "resend_invite",
        "cancel_invite",
        "approve_application",
        "decline_application",
    ],
    "sign_ins": ["sign_in"],
}


class Publish(BaseModel):
    body: str = Field(min_length=20, max_length=4000)
    place_name: str | None = Field(default=None, max_length=200)
    # Positions (1–3) of the photos to publish: only ones with no faces, house or plate numbers.
    photos: list[int] = Field(default_factory=list, max_length=3)
    # The project the reviewer links the report to (the suggestion, another candidate, or none).
    contract_id: str | None = Field(default=None, pattern=r"^[A-Za-z0-9-]{1,40}$")


class Reject(BaseModel):
    reason: Literal["names_person", "not_public_works", "duplicate", "not_enough_detail", "own"]
    # The reviewer's own words, for "own": what the reporter reads on the track page.
    text: str | None = Field(default=None, max_length=300)

    def told(self) -> str:
        """What the reporter is told."""
        if self.reason != "own":
            return REASONS[self.reason]
        own = (self.text or "").strip()
        if len(own) < 10:
            raise HTTPException(422, "Write the reason in at least 10 characters.")
        return own


# The decided reports a reviewer can look back at, by status.
PastStatus = Literal["published", "not_published", "closed", "all"]


class Invite(BaseModel):
    email: str = Field(pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$", max_length=200)
    role: Role


class Change(BaseModel):
    role: Role
    active: bool


def send_invite(db: Supabase, email: str) -> dict:
    """Email an invite; when it can't be sent, the one-time link to pass on instead."""
    try:
        return {"user_id": db.invite_by_email(email, STAFF_PAGE), "emailed": True}
    except EmailNotSent as error:
        user_id, link = db.invite_link(email, STAFF_PAGE)
        return {"user_id": user_id, "emailed": False, "reason": str(error), "invite_link": link}


def add_staff_routes(app: FastAPI, db: Supabase) -> None:
    @app.post("/staff/session")
    def signed_in(request: Request) -> dict:
        """Called once after signing in: who this is, and their role. Audited."""
        me = staff_member(db, request)
        db.rpc("record_action", {"p_actor": me.user_id, "p_action": "sign_in"})
        return {"email": me.email, "role": me.role}

    @app.get("/staff/queue")
    def queue(request: Request) -> list:
        staff_member(db, request)
        return db.rpc("moderation_queue", {})

    @app.get("/staff/reports")
    def past_reports(request: Request, status: PastStatus = "all") -> list:
        """Reports by status, newest first, for looking back at decided ones."""
        staff_member(db, request)
        return db.rpc("report_list", {"p_status": status})

    @app.get("/staff/reports/{report_id}")
    def open_report(report_id: int, request: Request) -> dict:
        """The report as sent, with links to its photos that work for ten minutes."""
        me = staff_member(db, request)
        report = db.rpc("open_report", {"p_actor": me.user_id, "p_report_id": report_id})
        if not report:
            raise HTTPException(404, "No report with this number.")
        for photo in report["photos"]:
            photo["url"] = db.signed_url(ORIGINALS, photo.pop("storage_path"))
        return report

    @app.post("/staff/reports/{report_id}/publish")
    def publish(report_id: int, decision: Publish, request: Request) -> dict:
        me = staff_member(db, request)
        report = db.rpc("open_report", {"p_actor": me.user_id, "p_report_id": report_id})
        if not report:
            raise HTTPException(404, "No report with this number.")
        if report["status"] not in ("received", "under_review"):
            raise HTTPException(409, "This report already has a decision.")
        originals = {p["position"]: p for p in report["photos"]}
        chosen = sorted(set(decision.photos))
        if any(n not in originals for n in chosen):
            raise HTTPException(422, "Choose photos this report has.")
        copied: list[str] = []
        try:
            for n in chosen:
                source = originals[n]["storage_path"]
                target = f"{db.schema}/{report_id}/{n}.{source.rsplit('.', 1)[-1]}"
                db.copy(ORIGINALS, source, PUBLISHED, target)
                copied.append(target)
            done = db.rpc(
                "publish_report",
                {
                    "p_actor": me.user_id,
                    "p_report_id": report_id,
                    "p_body": decision.body.strip(),
                    "p_place_name": (decision.place_name or "").strip() or None,
                    "p_photo_paths": copied,
                    "p_contract_id": decision.contract_id.upper() if decision.contract_id else None,
                },
            )
        except Exception:
            db.remove(PUBLISHED, copied)
            raise
        if not done:
            db.remove(PUBLISHED, copied)
            raise HTTPException(409, "This report already has a decision.")
        return {"status": "published"}

    @app.post("/staff/reports/{report_id}/reject")
    def reject(report_id: int, decision: Reject, request: Request) -> dict:
        me = staff_member(db, request)
        told = decision.told()
        done = db.rpc(
            "reject_report", {"p_actor": me.user_id, "p_report_id": report_id, "p_reason": told}
        )
        if not done:
            raise HTTPException(409, "This report already has a decision, or doesn’t exist.")
        return {"status": "not_published"}

    def team() -> list[dict]:
        """The members with their status (ADR 0037): invited (not yet signed in, the link maybe
        expired), active (signed in at least once), or access removed."""
        users = db.auth_users()
        now = dt.datetime.now(dt.UTC)
        listed = []
        for member in db.rpc("list_staff", {}):
            user = users.get(member["user_id"], {})
            signed_in = user.get("last_sign_in_at")
            invited = user.get("invited_at")
            status = "removed" if not member["active"] else "active" if signed_in else "invited"
            expired = bool(
                status == "invited"
                and invited
                and now - dt.datetime.fromisoformat(invited) > LINK_LIFE
            )
            listed.append(
                member
                | {
                    "status": status,
                    "invited_at": invited,
                    "last_sign_in_at": signed_in,
                    "link_expired": expired,
                }
            )
        return listed

    @app.get("/staff/members")
    def members(request: Request) -> list:
        staff_member(db, request, need="administrator")
        return team()

    @app.post("/staff/members", status_code=201)
    def invite(invite: Invite, request: Request) -> dict:
        """Invite someone by email (ADR 0037), as a reviewer or an administrator."""
        me = staff_member(db, request, need="administrator")
        email = invite.email.strip().lower()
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
                "p_role": invite.role,
                "p_active": True,
            },
        )
        return sent

    def invited_member(user_id: str) -> dict:
        found = next((m for m in team() if m["user_id"] == user_id), None)
        if not found:
            raise HTTPException(404, "No member with this id.")
        if found["status"] != "invited":
            raise HTTPException(409, "They have already joined: change their access instead.")
        return found

    @app.post("/staff/members/{user_id}/resend")
    def resend(user_id: str, request: Request) -> dict:
        me = staff_member(db, request, need="administrator")
        member = invited_member(user_id)
        try:
            sent = send_invite(db, member["email"])
        except ValueError as error:
            raise HTTPException(409, str(error)) from error
        db.rpc(
            "note_invite_sent_again",
            {"p_actor": me.user_id, "p_user_id": user_id, "p_email": member["email"]},
        )
        return sent

    @app.post("/staff/members/{user_id}/cancel")
    def cancel(user_id: str, request: Request) -> dict:
        """Cancel an invite not yet accepted: its unused account is deleted, so the email can be
        invited again later."""
        me = staff_member(db, request, need="administrator")
        invited_member(user_id)
        db.rpc("cancel_invite", {"p_actor": me.user_id, "p_user_id": user_id})
        db.delete_user(user_id)
        return {"cancelled": True}

    @app.post("/staff/members/{user_id}")
    def change(user_id: str, change: Change, request: Request) -> dict:
        me = staff_member(db, request, need="administrator")
        if user_id == me.user_id:
            raise HTTPException(409, "You can’t change your own role or access.")
        current = next((m for m in db.rpc("list_staff", {}) if m["user_id"] == user_id), None)
        if not current:
            raise HTTPException(404, "No staff member with this id.")
        db.rpc(
            "set_staff",
            {
                "p_actor": me.user_id,
                "p_user_id": user_id,
                "p_email": current["email"],
                "p_role": change.role,
                "p_active": change.active,
            },
        )
        return {"role": change.role, "active": change.active}

    @app.get("/staff/audit")
    def audit(
        request: Request,
        before: Annotated[int | None, Query(ge=1)] = None,
        limit: Annotated[int, Query(ge=1, le=200)] = 50,
        kind: AuditKind = "everything",
        who: uuid.UUID | None = None,
        date_from: Annotated[dt.date | None, Query(alias="from")] = None,
        date_to: Annotated[dt.date | None, Query(alias="to")] = None,
    ) -> list:
        staff_member(db, request, need="administrator")
        return db.rpc(
            "audit_page",
            {
                "p_before": before,
                "p_limit": limit,
                # "Everything" leaves out sign-ins: they have their own filter.
                "p_actions": AUDIT_KINDS.get(kind),
                "p_skip_actions": AUDIT_KINDS["sign_ins"] if kind == "everything" else None,
                "p_actor": str(who) if who else None,
                "p_from": date_from.isoformat() if date_from else None,
                "p_to": date_to.isoformat() if date_to else None,
            },
        )
