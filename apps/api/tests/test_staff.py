"""Staff: sign-in checks, the queue, moderation, staff management, and the audit trail
(spec: docs/specs/A12-B8-reports.md, criteria 4–7). Real accounts, signed in through Supabase Auth.
"""

import datetime as dt
import io

import httpx
from ghostwatch_api.settings import settings
from PIL import Image

REPORT = {
    "body": "The rainwater collector listed here is not at the barangay hall; nothing was built.",
    "latitude": "7.2546",
    "longitude": "124.99802",
    "place_name": "Brgy. New Alimodian, Matalam, Cotabato",
    "contract_id": "24MC0100",
}


def photo(color) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (16, 16), color).save(out, "JPEG")
    return out.getvalue()


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def send(client, photos=0) -> str:
    files = [("photo", (f"p{n}.jpg", photo((n * 80, 90, 40)), "image/jpeg")) for n in range(photos)]
    response = client.post("/reports", data=REPORT, files=files or None)
    assert response.status_code == 201
    return response.json()["code"]


def report_id(client, accounts, code) -> int:
    """The newest queued report (the one just sent: sent from its own address, in order)."""
    queue = client.get("/staff/queue", headers=as_(accounts, "reviewer")).json()
    return queue[-1]["id"]


def test_staff_pages_need_a_staff_account(client, accounts):
    assert client.get("/staff/queue").status_code == 401
    bad = {"Authorization": "Bearer not.a.token"}
    assert client.get("/staff/queue", headers=bad).status_code == 401
    assert client.get("/staff/queue", headers=as_(accounts, "outsider")).status_code == 403
    me = client.post("/staff/session", headers=as_(accounts, "reviewer")).json()
    assert me["role"] == "reviewer"


def test_publishing_shows_only_the_moderated_text_and_chosen_photo(client, accounts, db):
    code = send(client, photos=2)
    rid = report_id(client, accounts, code)
    staff = as_(accounts, "reviewer")

    opened = client.get(f"/staff/reports/{rid}", headers=staff).json()
    assert opened["body"] == REPORT["body"]
    assert [p["position"] for p in opened["photos"]] == [1, 2]
    assert httpx.get(opened["photos"][0]["url"]).status_code == 200  # a short-lived link works
    assert client.get(f"/track/{code}").json()["status"] == "under_review"

    edited = "The rainwater collector listed for this project is not at the barangay hall."
    assert opened["matched_contract_id"] == "24MC0100"  # the suggestion the reviewer sees
    assert opened["match_candidates"][0]["contract_id"] == "24MC0100"
    decision = {
        "body": edited,
        "place_name": "Matalam, Cotabato",
        "photos": [2],
        "contract_id": "24MC0100",
    }
    assert (
        client.post(f"/staff/reports/{rid}/publish", json=decision, headers=staff).status_code
        == 200
    )

    tracked = client.get(f"/track/{code}").json()
    assert tracked["status"] == "published"
    assert tracked["published"]["body"] == edited
    assert tracked["published"]["report_id"] == rid  # so the map can show it first
    [path] = tracked["published"]["photo_paths"]
    public = {"apikey": settings().supabase_publishable_key, "Accept-Profile": "test"}
    feed = httpx.get(f"{db.url}/rest/v1/published_reports?report_id=eq.{rid}", headers=public)
    assert feed.json()[0]["body"] == edited  # the public sees the edit, never the original
    assert feed.json()[0]["contract_id"] == "24MC0100"
    assert httpx.get(db.public_url("report-photos", path)).status_code == 200
    again = client.post(f"/staff/reports/{rid}/publish", json=decision, headers=staff)
    assert again.status_code == 409


def test_not_publishing_tells_the_reporter_why(client, accounts):
    code = send(client)
    rid = report_id(client, accounts, code)
    staff = as_(accounts, "reviewer")
    answer = client.post(
        f"/staff/reports/{rid}/reject", json={"reason": "names_person"}, headers=staff
    )
    assert answer.status_code == 200
    tracked = client.get(f"/track/{code}").json()
    assert tracked["status"] == "not_published"
    assert tracked["history"][-1]["reason"] == "It names or shows a private person."
    assert tracked["published"] is None


def test_a_reviewer_can_give_a_reason_of_their_own(client, accounts):
    code = send(client)
    rid = report_id(client, accounts, code)
    staff = as_(accounts, "reviewer")
    short = {"reason": "own", "text": "No."}
    assert client.post(f"/staff/reports/{rid}/reject", json=short, headers=staff).status_code == 422
    own = {"reason": "own", "text": "The photo shows a private house, not the dike."}
    assert client.post(f"/staff/reports/{rid}/reject", json=own, headers=staff).status_code == 200
    tracked = client.get(f"/track/{code}").json()
    assert tracked["history"][-1]["reason"] == own["text"]


def test_decided_reports_can_be_listed_and_opened_again(client, accounts):
    code = send(client)
    rid = report_id(client, accounts, code)
    staff = as_(accounts, "reviewer")
    reason = {"reason": "duplicate"}
    assert (
        client.post(f"/staff/reports/{rid}/reject", json=reason, headers=staff).status_code == 200
    )
    waiting = [r["id"] for r in client.get("/staff/queue", headers=staff).json()]
    assert rid not in waiting  # decided: no longer waiting
    past = client.get("/staff/reports?status=not_published", headers=staff).json()
    assert rid in [r["id"] for r in past] and past[0]["changed_at"]
    assert all(r["status"] == "not_published" for r in past)
    every = [r["id"] for r in client.get("/staff/reports", headers=staff).json()]
    assert rid in every
    assert client.get("/staff/reports?status=nonsense", headers=staff).status_code == 422
    opened = client.get(f"/staff/reports/{rid}", headers=staff).json()
    assert opened["status"] == "not_published"
    assert opened["history"][-1]["reason"] == "It repeats a report that was already sent."
    assert opened["published"] is None


def test_only_administrators_manage_staff_and_read_the_audit_log(client, accounts, no_email):
    reviewer, admin = as_(accounts, "reviewer"), as_(accounts, "administrator")
    assert client.get("/staff/members", headers=reviewer).status_code == 403
    assert client.get("/staff/audit", headers=reviewer).status_code == 403

    invited = client.post(
        "/staff/members",
        json={"email": "gw-test-invited@example.com", "role": "reviewer"},
        headers=admin,
    )
    assert invited.status_code == 201
    accounts["created"].append(invited.json()["user_id"])
    assert invited.json()["emailed"] is True
    assert no_email == ["gw-test-invited@example.com"]  # the invite went by email
    again = client.post(
        "/staff/members",
        json={"email": "gw-test-invited@example.com", "role": "reviewer"},
        headers=admin,
    )
    assert again.status_code == 409

    user_id = invited.json()["user_id"]
    changed = client.post(
        f"/staff/members/{user_id}", json={"role": "reviewer", "active": False}, headers=admin
    )
    assert changed.status_code == 200
    me = accounts["ids"]["administrator"]
    own = client.post(
        f"/staff/members/{me}", json={"role": "reviewer", "active": True}, headers=admin
    )
    assert own.status_code == 409

    log = client.get("/staff/audit", headers=admin).json()
    actions = {(entry["action"], entry["actor"]) for entry in log}
    assert ("set_staff", me) in actions
    assert ("publish_report", accounts["ids"]["reviewer"]) in actions


def test_the_audit_log_reads_by_kind_who_and_dates(client, accounts, no_email):
    admin = as_(accounts, "administrator")
    me = accounts["ids"]["administrator"]
    client.post("/staff/session", headers=admin)  # a sign-in
    invited = client.post(
        "/staff/members",
        json={"email": "gw-test-audit@example.com", "role": "reviewer"},
        headers=admin,
    )
    user_id = invited.json()["user_id"]
    accounts["created"].append(user_id)
    client.post(
        f"/staff/members/{user_id}", json={"role": "reviewer", "active": False}, headers=admin
    )

    def read(**params) -> list[dict]:
        answer = client.get("/staff/audit", params=params, headers=admin)
        assert answer.status_code == 200
        return answer.json()

    # Everything but sign-ins, which have their own filter.
    assert "sign_in" not in {e["action"] for e in read()}
    assert {e["action"] for e in read(kind="sign_ins")} == {"sign_in"}

    team = read(kind="team", who=me)
    assert {e["action"] for e in team} <= {
        "set_staff",
        "resend_invite",
        "cancel_invite",
        "approve_application",
        "decline_application",
    }
    assert {e["actor"] for e in team} == {me}
    # A team change records what the member had before: nothing when invited, then access.
    mine = [e["details"] for e in team if e["details"].get("user_id") == user_id]
    assert [d.get("was") for d in mine] == [{"role": "reviewer", "active": True}, None]

    today = dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date()
    assert any(e["details"].get("user_id") == user_id for e in read(**{"from": today, "to": today}))
    yesterday = today - dt.timedelta(days=1)
    assert all(e["details"].get("user_id") != user_id for e in read(kind="team", to=yesterday))
    assert len(read(limit=1)) == 1
    assert client.get("/staff/audit?kind=gossip", headers=admin).status_code == 422


def test_a_sign_in_that_cant_be_checked_says_so_not_that_it_ended(client, accounts, monkeypatch):
    # Supabase's public keys unreachable (a slow network): try again, not "your session has ended".
    import jwt
    from ghostwatch_api import auth

    class Unreachable:
        def get_signing_key_from_jwt(self, token):
            raise jwt.PyJWKClientConnectionError("timed out")

    monkeypatch.setattr(auth, "_keys", lambda: Unreachable())
    headers = {"Authorization": f"Bearer {accounts['tokens']['reviewer']}"}
    answer = client.post("/staff/session", headers=headers)
    assert answer.status_code == 503
    assert "couldn’t check your sign-in" in answer.json()["detail"]


def member(client, admin, email: str) -> dict:
    return next(
        m for m in client.get("/staff/members", headers=admin).json() if m["email"] == email
    )


def test_members_are_listed_by_status_and_invites_can_be_resent_or_cancelled(client, accounts, db):
    admin = as_(accounts, "administrator")
    me = member(client, admin, client.post("/staff/session", headers=admin).json()["email"])
    assert me["status"] == "active" and me["last_sign_in_at"]

    email = "gw-test-pending@example.com"
    invited = client.post(
        "/staff/members", json={"email": email, "role": "reviewer"}, headers=admin
    )
    user_id = invited.json()["user_id"]
    accounts["created"].append(user_id)
    pending = member(client, admin, email)
    assert pending["status"] == "invited" and pending["invited_at"]
    assert pending["link_expired"] is False

    assert client.post(f"/staff/members/{user_id}/resend", headers=admin).json()["emailed"] is True
    # Someone who has joined isn't re-invited or cancelled: their access is changed instead.
    joined = accounts["ids"]["reviewer"]
    assert client.post(f"/staff/members/{joined}/resend", headers=admin).status_code == 409
    assert client.post(f"/staff/members/{joined}/cancel", headers=admin).status_code == 409

    assert client.post(f"/staff/members/{user_id}/cancel", headers=admin).json() == {
        "cancelled": True
    }
    assert email not in [m["email"] for m in client.get("/staff/members", headers=admin).json()]
    assert (
        user_id not in db.auth_users()
    )  # the unused account is gone; the email can be invited again
    log = client.get("/staff/audit", headers=admin).json()
    assert {"resend_invite", "cancel_invite"} <= {entry["action"] for entry in log}


def test_an_invite_that_cant_be_emailed_gives_the_link_instead(client, accounts, db, monkeypatch):
    from ghostwatch_api.supabase import EmailNotSent

    def refuse(email, redirect_to):
        raise EmailNotSent("Too many emails were sent in the last hour.")

    monkeypatch.setattr(db, "invite_by_email", refuse)
    admin = as_(accounts, "administrator")
    invited = client.post(
        "/staff/members", json={"email": "gw-test-unsent@example.com", "role": "reviewer"},
        headers=admin,
    )  # fmt: skip
    assert invited.status_code == 201
    body = invited.json()
    accounts["created"].append(body["user_id"])
    assert body["emailed"] is False
    assert body["reason"] == "Too many emails were sent in the last hour."
    assert "/auth/v1/verify" in body["invite_link"]
