"""A run's state: its row, its trail, what is next, and the draft card at the end."""

from fastapi import HTTPException
from ghostwatch_core.documents.ai import Chain
from ghostwatch_core.documents.fetch import Fetcher
from ghostwatch_core.documents.sources import DOC_TYPES
from ghostwatch_core.ledger.record import published_entry

from ghostwatch_api.runs.support import FOLDER, json_safe
from ghostwatch_api.settings import ai_keys
from ghostwatch_api.site_photos import VISION_CHAIN, choose
from ghostwatch_api.supabase import Supabase


class RunState:
    """A run's database, its AI chains and fetcher, and its state."""

    def __init__(self, db: Supabase) -> None:
        self.db = db
        self.fetcher = Fetcher(FOLDER)
        self.chain = Chain(keys=ai_keys())
        self.vision = Chain(keys=ai_keys(), models=VISION_CHAIN)

    def load(self, run_id: int) -> dict:
        run = self.db.rpc("run_for_step", {"p_run_id": run_id})
        if not run:
            raise HTTPException(404, "No run with this number.")
        if run["state"] != "running":
            raise HTTPException(409, "This run isn't running.")
        return run

    def record(self, run: dict, name: str | None, status: str = "", summary: str = "",
               detail: dict | None = None) -> None:  # fmt: skip
        """A step done: its line in the trail, and the run's progress so far."""
        self.db.rpc(
            "record_step",
            {
                "p_run_id": run["run_id"],
                "p_name": name,
                "p_status": status,
                "p_summary": summary,
                "p_detail": json_safe(detail or {}),
                "p_work": json_safe(run["work"]),
            },
        )

    def stop(self, run: dict, message: str) -> None:
        self.record(run, "Stopped", "failed", message[:500])
        self.db.rpc(
            "finish_run", {"p_run_id": run["run_id"], "p_draft": None, "p_error": message[:500]}
        )

    @staticmethod
    def next_step(run: dict) -> dict:
        work = run["work"]
        if not work.get("record_done"):
            return {"step": "record"}
        if not work.get("review_done"):
            return {"step": "review"}
        if not work.get("photos_done"):
            return {"step": "photos", "photos": choose(run.get("photos") or [])}
        done = work.get("documents_done", [])
        for doc_type in DOC_TYPES:
            if doc_type not in done:
                pending = (work.get("pending") or {}).get(doc_type)
                if pending:
                    return {"step": "read_pages", "doc_type": doc_type, "pages": pending["pages"]}
                return {"step": "document", "doc_type": doc_type}
        return {"step": "finish"}

    def finish(self, run: dict) -> None:
        work = run["work"]
        entry = published_entry(work["record"])
        # The AI's findings travel with the record; only those an administrator marks as holding
        # up are published (publish_project).
        entry["record"]["ai_review"] = (work.get("review") or {}).get("findings", [])
        entry["record"]["photo_review"] = work.get("photo_review")
        documents = [work["documents"][d] for d in DOC_TYPES if d in work.get("documents", {})]
        self.record(run, "Prepare the card", "done",
                    "Draft ready: review it, then publish it to the map", {"band": entry["row"]["band"]})  # fmt: skip
        self.db.rpc(
            "finish_run",
            {"p_run_id": run["run_id"],
             "p_draft": json_safe({"entry": entry, "documents": documents,
                               "record_sha256": work.get("record_sha256")}),
             "p_error": None},
        )  # fmt: skip
