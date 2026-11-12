"""Routes only Supabase's scheduler (and the developer, for checks) may call, with a secret
(`GHOSTWATCH_SCHEDULER_SECRET`; ADR 0038). Without the secret set, the routes don't exist."""

import hmac
from collections.abc import Callable
from typing import Annotated

from fastapi import FastAPI, Header, HTTPException, Query

from ghostwatch_api.dpwh_api import Challenged, DpwhApi, Unanswered
from ghostwatch_api.settings import scheduler_secret
from ghostwatch_api.supabase import Supabase


def add_internal_routes(app: FastAPI, db: Supabase, dpwh: Callable[[], DpwhApi] = DpwhApi) -> None:
    def allowed(secret: str | None) -> None:
        expected = scheduler_secret()
        if not expected:
            raise HTTPException(404)
        if not secret or not hmac.compare_digest(secret.encode(), expected.encode()):
            raise HTTPException(401, "Not allowed.")

    @app.post("/internal/dpwh/probe")
    def probe(
        x_ghostwatch_secret: Annotated[str | None, Header()] = None,
        limit: Annotated[int, Query(ge=1, le=1000)] = 2,
        source: Annotated[str, Query(pattern=r"^[a-z]{1,20}$")] = "render",
    ) -> dict:
        """One request for the first page of DPWH's list, recorded in `dpwh_probes`, to measure
        how often DPWH answers this server and at what page size (plan step 1)."""
        allowed(x_ghostwatch_secret)
        try:
            answer = dpwh().page(1, limit)
        except (Challenged, Unanswered) as error:
            result = {
                "answered": False,
                "challenged": isinstance(error, Challenged),
                "reason": str(error),
            }
        else:
            data = answer.data()
            result = {
                "answered": True,
                "challenged": False,
                "status": answer.status,
                "seconds": answer.seconds,
                "size": answer.size,
                "sha256": answer.sha256,
                "projects": len(data.get("data") or []),
                "total": (data.get("pagination") or {}).get("totalCount"),
            }
        db.rpc(
            "record_dpwh_probe",
            {
                "p_source": source,
                "p_page_size": limit,
                "p_answered": result["answered"],
                "p_challenged": result["challenged"],
                "p_status": result.get("status"),
                "p_seconds": result.get("seconds"),
                "p_reason": result.get("reason"),
            },
        )
        return result
