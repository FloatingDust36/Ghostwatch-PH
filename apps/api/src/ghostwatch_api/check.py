"""Check the API's settings against the real Supabase project, printing no secret.

uv run --package ghostwatch-api python -m ghostwatch_api.check
"""

import sys

import httpx

from ghostwatch_api.settings import settings

REPORT_TABLES = (
    "reports",
    "report_photos",
    "report_events",
    "published_reports",
    "staff",
    "audit_log",
)


def main() -> int:
    s = settings()
    ok = True

    def line(label: str, good: bool, detail: str) -> None:
        nonlocal ok
        ok = ok and good
        print(f"{'ok     ' if good else 'PROBLEM'}  {label}: {detail}")

    # The API reaches the database over HTTPS with the secret key (the developer's network drops
    # direct database connections); every private table must answer it.
    secret = {"apikey": s.supabase_secret_key, "Authorization": f"Bearer {s.supabase_secret_key}"}
    found = [
        table
        for table in REPORT_TABLES
        if httpx.get(
            f"{s.supabase_url}/rest/v1/{table}?limit=1", headers=secret, timeout=15
        ).status_code
        == 200
    ]
    line("database", len(found) == len(REPORT_TABLES), f"{len(found)} of 6 report tables reached")

    r = httpx.get(f"{s.supabase_url}/storage/v1/bucket", headers=secret, timeout=15)
    buckets = sorted(b["id"] for b in r.json()) if r.status_code == 200 else []
    line("secret key", buckets == ["report-originals", "report-photos"], f"buckets {buckets}")

    public = {"apikey": s.supabase_publishable_key}
    hidden = httpx.get(f"{s.supabase_url}/rest/v1/reports?select=id", headers=public, timeout=15)
    line(
        "reports hidden from the public", hidden.status_code in (401, 403), str(hidden.status_code)
    )
    feed = httpx.get(
        f"{s.supabase_url}/rest/v1/published_reports?select=report_id", headers=public, timeout=15
    )
    line("public feed readable", feed.status_code == 200, str(feed.status_code))

    keys = httpx.get(s.supabase_jwks_url, timeout=15)
    count = len(keys.json().get("keys", [])) if keys.status_code == 200 else 0
    line("sign-in keys", count > 0, f"{count} public key(s)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
