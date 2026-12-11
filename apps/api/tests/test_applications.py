"""Applications to be a watcher (A23): apply, check by code, approve, decline."""

import secrets


def as_(accounts, name: str) -> dict:
    return {"Authorization": f"Bearer {accounts['tokens'][name]}"}


def application(**changes) -> dict:
    return {
        "name": "Maria Santos",
        "email": f"gw-test-apply-{secrets.token_hex(4)}@example.com",
        "place": "Malolos City, Bulacan",
        "reason": "I want to check the flood works in our barangay against their records.",
    } | changes


def apply(client, **changes) -> tuple[str, str]:
    """Send an application; its code and email."""
    sent = application(**changes)
    answer = client.post("/watcher-applications", json=sent)
    assert answer.status_code == 201, answer.text
    return answer.json()["code"], sent["email"]


def listed(client, accounts, email: str) -> dict:
    found = client.get("/staff/applications", headers=as_(accounts, "administrator"))
    assert found.status_code == 200, found.text
    return next(a for a in found.json() if a["email"] == email)


def test_an_application_is_checked_with_its_code_and_shows_only_its_status(client):
    code, _ = apply(client)
    status = client.get(f"/watcher-applications/{code.lower()}").json()
    assert status["status"] == "received"
    assert set(status) == {"status", "reason", "sent_at", "decided_at"}  # nothing personal
    assert client.get("/watcher-applications/GW-00000-00000").status_code == 404


def test_an_application_needs_every_part(client):
    for missing in (
        {"name": " "},
        {"email": "not an address"},
        {"place": ""},
        {"reason": "too short"},
    ):
        assert client.post("/watcher-applications", json=application(**missing)).status_code == 422


def test_one_network_can_apply_three_times_a_day(client):
    for _ in range(3):
        apply(client)
    assert client.post("/watcher-applications", json=application()).status_code == 429


def test_only_administrators_see_and_decide_applications(client, accounts):
    _, email = apply(client)
    found = listed(client, accounts, email)
    reviewer = as_(accounts, "reviewer")
    assert client.get("/staff/applications").status_code == 401
    assert client.get("/staff/applications", headers=reviewer).status_code == 403
    url = f"/staff/applications/{found['id']}"
    assert client.post(f"{url}/approve", headers=reviewer).status_code == 403
    declined = client.post(f"{url}/decline", headers=reviewer, json={"reason": "duplicate"})
    assert declined.status_code == 403


def test_approving_invites_the_applicant_as_a_reviewer(client, accounts, no_email):
    admin = as_(accounts, "administrator")
    code, email = apply(client)
    url = f"/staff/applications/{listed(client, accounts, email)['id']}/approve"
    approved = client.post(url, headers=admin)
    assert approved.status_code == 200, approved.text
    accounts["created"].append(approved.json()["user_id"])
    assert approved.json()["emailed"] is True
    assert no_email == [email]
    member = next(
        m for m in client.get("/staff/members", headers=admin).json() if m["email"] == email
    )
    assert (member["role"], member["status"]) == ("reviewer", "invited")
    assert client.get(f"/watcher-applications/{code}").json()["status"] == "approved"
    assert client.post(url, headers=admin).status_code == 409  # already decided
    log = client.get("/staff/audit", params={"kind": "team"}, headers=admin).json()
    assert any(e["action"] == "approve_application" and e["details"]["email"] == email for e in log)


def test_declining_tells_the_applicant_why(client, accounts):
    admin = as_(accounts, "administrator")
    code, email = apply(client)
    url = f"/staff/applications/{listed(client, accounts, email)['id']}/decline"
    short = client.post(url, headers=admin, json={"reason": "own", "text": "No."})
    assert short.status_code == 422
    answer = client.post(url, headers=admin, json={"reason": "enough_watchers"})
    assert answer.status_code == 200, answer.text
    status = client.get(f"/watcher-applications/{code}").json()
    assert status["status"] == "declined"
    assert status["reason"] == "We aren’t adding more watchers right now."
    assert client.post(url, headers=admin, json={"reason": "duplicate"}).status_code == 409


def test_an_administrator_can_decline_in_their_own_words(client, accounts):
    admin = as_(accounts, "administrator")
    code, email = apply(client)
    url = f"/staff/applications/{listed(client, accounts, email)['id']}/decline"
    own = "Please apply again after the rainy season."
    assert client.post(url, headers=admin, json={"reason": "own", "text": own}).status_code == 200
    assert client.get(f"/watcher-applications/{code}").json()["reason"] == own
