"""What broke in the API, kept in the database and sent to no one else (ADR 0098).

A row carries the route's pattern, the method, the exception's class, a truncated message and the
stack trace. It carries nothing read from the request. That is by construction, not by filtering:
this module is handed the exception and the request's route, and never looks at the body, the form,
the query string, the headers, or the sender's address. A stack trace holds the code's own lines,
not the values that passed through them.

The one thing to keep watching is the message: an exception can quote what caused it. Never raise
an error whose text repeats something a person typed.
"""

import logging
import traceback

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from ghostwatch_api.auth import staff_member
from ghostwatch_api.supabase import Supabase

log = logging.getLogger(__name__)

SORRY = "Something went wrong at our end. Please try again."
MOST_MESSAGE = 500
MOST_TRACE = 20_000


def route_of(request: Request) -> str:
    """The route's pattern, "/staff/runs/{run_id}/record", never the address asked for: that one
    holds a contract ID or a tracking code."""
    return getattr(request.scope.get("route"), "path", None) or "(no route)"


def record(db: Supabase, request: Request, error: BaseException) -> None:
    """Keep what broke. Never raises: a database that cannot take the row must not become a second
    failure for the person already waiting on the first."""
    try:
        trace = "".join(traceback.format_exception(type(error), error, error.__traceback__))
        db.rpc(
            "record_error",
            {
                "p_route": route_of(request),
                "p_method": request.method,
                "p_kind": type(error).__name__,
                "p_message": str(error)[:MOST_MESSAGE],
                # The end of a trace is where the failure is; the start is framework plumbing.
                "p_trace": trace[-MOST_TRACE:],
            },
        )
    # Nothing here may reach the person: stdout keeps the reason instead.
    except Exception:
        log.exception("an error could not be recorded")


def add_error_routes(app: FastAPI, db: Supabase) -> None:
    @app.exception_handler(Exception)
    def unhandled(request: Request, error: Exception) -> JSONResponse:
        record(db, request, error)
        return JSONResponse({"detail": SORRY}, 500)

    @app.get("/staff/errors")
    def errors(request: Request, before: int | None = None, limit: int = 50) -> list[dict]:
        """The newest errors, for an administrator. `before` is the last id of the page before."""
        staff_member(db, request, need="administrator")
        return db.rpc("error_page", {"p_before": before, "p_limit": limit})
