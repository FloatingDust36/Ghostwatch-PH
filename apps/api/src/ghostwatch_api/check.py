"""Check the API's settings against the real Supabase project, printing no secret.

uv run --package ghostwatch-api python -m ghostwatch_api.check
"""

import sys

import httpx

from ghostwatch_api.settings import settings

# Tables only the API's secret key may read.
PRIVATE_TABLES = (
    "reports",
    "report_photos",
    "report_events",
    "staff",
    "audit_log",
    "runs",
    "run_steps",
    "project_work",
    "imports",
    "uploaded_documents",
    "watcher_applications",
    "errors",
)
# Tables anyone may read: what was published.
PUBLIC_TABLES = ("published_reports", "project_sites", "document_findings")
# The Storage buckets the API and the pipeline use.
BUCKETS = {
    "bulk",
    "document-copies",
    "imports",
    "map",
    "reference",
    "report-originals",
    "report-photos",
    "uploaded-documents",
}


def main() -> int:
    s = settings()
    ok = True

    def line(label: str, good: bool, detail: str) -> None:
        nonlocal ok
        ok = ok and good
        print(f"{'ok     ' if good else 'PROBLEM'}  {label}: {detail}")

    def status(table: str, headers: dict[str, str]) -> int:
        return httpx.get(
            f"{s.supabase_url}/rest/v1/{table}?limit=1", headers=headers, timeout=15
        ).status_code

    # The API reaches the database over HTTPS with the secret key (the developer's network drops
    # direct database connections); every private table must answer it.
    secret = {"apikey": s.supabase_secret_key, "Authorization": f"Bearer {s.supabase_secret_key}"}
    unreached = [t for t in PRIVATE_TABLES if status(t, secret) != 200]
    line(
        "database",
        not unreached,
        f"{len(PRIVATE_TABLES) - len(unreached)} of {len(PRIVATE_TABLES)} private tables reached"
        + (f"; not reached: {', '.join(unreached)}" if unreached else ""),
    )

    r = httpx.get(f"{s.supabase_url}/storage/v1/bucket", headers=secret, timeout=15)
    buckets = {b["id"] for b in r.json()} if r.status_code == 200 else set()
    missing = sorted(BUCKETS - buckets)
    line(
        "secret key",
        not missing,
        f"{len(buckets)} buckets" + (f"; missing {missing}" if missing else ""),
    )

    public = {"apikey": s.supabase_publishable_key}
    open_tables = [t for t in PRIVATE_TABLES if status(t, public) not in (401, 403)]
    line(
        "private tables hidden from the public",
        not open_tables,
        f"{len(PRIVATE_TABLES) - len(open_tables)} of {len(PRIVATE_TABLES)} refuse the public key"
        + (f"; readable: {', '.join(open_tables)}" if open_tables else ""),
    )
    unreadable = [t for t in PUBLIC_TABLES if status(t, public) != 200]
    line(
        "published tables readable",
        not unreadable,
        f"{len(PUBLIC_TABLES) - len(unreadable)} of {len(PUBLIC_TABLES)} answer the public key",
    )

    keys = httpx.get(s.supabase_jwks_url, timeout=15)
    count = len(keys.json().get("keys", [])) if keys.status_code == 200 else 0
    line("sign-in keys", count > 0, f"{count} public key(s)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
