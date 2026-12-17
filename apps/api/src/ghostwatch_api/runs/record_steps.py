"""The steps that read the record itself."""

import datetime as dt
import json
import tempfile
from pathlib import Path

import duckdb
from fastapi import HTTPException
from ghostwatch_core.documents.ai import AllBusy
from ghostwatch_core.dpwh import RAW_COLUMNS, data_gaps
from ghostwatch_core.ledger.bidders import build_bidders
from ghostwatch_core.ledger.components import build_components
from ghostwatch_core.ledger.location import locate_projects
from ghostwatch_core.ledger.projects import build_projects
from ghostwatch_core.ledger.raw import RAW_SCHEMA, RawSnapshot, connect
from ghostwatch_core.ledger.record import (
    BIDDER_FIELDS,
    PROJECT_FIELDS,
    PROVENANCE,
    SITE_FIELDS,
    plain,
    project_record,
)
from ghostwatch_core.ledger.redflags import build_red_flags
from ghostwatch_core.ledger.sites import place_components

from ghostwatch_api.changes import flat_record, what_changed
from ghostwatch_api.reference import reference
from ghostwatch_api.review import review
from ghostwatch_api.runs.state import RunState
from ghostwatch_api.runs.support import API, GOVERNMENT_WORK, plural, timed
from ghostwatch_api.site_photos import choose, review_photos


class RecordSteps(RunState):
    """The steps that read the record: the rules' checks, the AI's review, and DPWH's photos."""

    def review_record(self, run: dict) -> None:
        work = run["work"]
        work["review_done"] = True
        flags = [f["code"] for f in work["record"].get("red_flags", [])]
        try:
            gaps = [g["field"] for g in work["record"].get("data_gaps", [])]
            # The record as DPWH published it.
            with timed(self.chain) as took:
                findings, model, dropped = review(self.chain, run["record"], flags, gaps)
        except AllBusy as busy:
            work["review"] = {
                "findings": [],
                "skipped": "none of the free AI models gave an answer",
            }
            self.record(run, "AI review of the record", "skipped",
                        "Skipped: none of the free AI models gave an answer; run again later",
                        {"tried": str(busy).split("; ")} | took)  # fmt: skip
            return
        work["review"] = {"findings": findings, "model": model, "dropped": dropped}
        if findings:
            summary = (f"{plural(len(findings), 'thing')} to look at, by {model}: "
                       + "; ".join(f["title"] for f in findings))  # fmt: skip
        else:
            summary = f"Nothing more to look at, by {model}"
        if dropped:
            summary += f" ({plural(dropped, 'finding')} dropped: not grounded in the record)"
        self.record(run, "AI review of the record", "warning" if findings else "done",
                    summary[:500], {"findings": findings} | took)  # fmt: skip

    def review_photos(self, run: dict, pictures: list[bytes]) -> None:
        work = run["work"]
        name = "Photo review"
        chosen = choose(run.get("photos") or [])
        if len(pictures) != len(chosen):
            raise HTTPException(422, f"This step reviews exactly {len(chosen)} photos.")
        work["photos_done"] = True
        work["photo_review"] = None
        if run.get("photos") is None:
            self.record(run, name, "skipped",
                        "Skipped: this project's photo list wasn't read; fetch it again")  # fmt: skip
            return
        if not chosen:
            self.record(run, name, "skipped", "DPWH has no photos of this project")
            return
        try:
            with timed(self.vision) as took:
                findings, model, dropped = review_photos(
                    self.vision, run["record"], chosen, pictures
                )
        except AllBusy as busy:
            self.record(run, name, "skipped",
                        "Skipped: none of the free vision models gave an answer; run again later",
                        {"tried": str(busy).split("; ")} | took)  # fmt: skip
            return
        work["photo_review"] = {"photos": chosen, "findings": findings, "model": model}
        looked = plural(len(chosen), "photo")
        if findings:
            summary = (f"{plural(len(findings), 'thing')} to look at in {looked}, by {model}: "
                       + "; ".join(f["title"] for f in findings))  # fmt: skip
        else:
            summary = f"Nothing wrong seen in {looked}, by {model}"
        if dropped:
            summary += f" ({plural(dropped, 'finding')} dropped)"
        self.record(run, name, "warning" if findings else "done", summary[:500],
                    {"findings": findings} | took)  # fmt: skip

    def check_record(self, run: dict) -> None:
        ref = reference(self.db)
        changes = what_changed(
            run["record"], run["comparison"], flat_record(run.get("published_record"))
        )
        with tempfile.TemporaryDirectory(prefix="ghostwatch-run-") as folder:
            raw = self._raw(run, Path(folder))
            con = connect(raw, f"run-{run['run_id']}")
            projects_report = build_projects(con)
            bidders = build_bidders(con)
            components = build_components(con)
            summary = (
                "A project not on the map"
                if run["comparison"] == "new"
                else f"Changed since the map's data: {'; '.join(changes)}"
            )
            self.record(run, "Read the record", "done", summary[:500],
                        {"comparison": run["comparison"], "changes": changes})  # fmt: skip
            self.record(
                run,
                "Build the record",
                "done",
                f"{plural(bidders['bidders'], 'bidder')}, "
                f"{plural(components['components'], 'component')}",
                {"projects": projects_report, "bidders": bidders, "components": components},
            )
            points = con.execute(
                "select longitude, latitude from components "
                "where latitude is not null and longitude is not null"
            ).fetchall()
            shapes = ref.shapes_near([p[0] for p in points], [p[1] for p in points])
            placed = place_components(con, shapes, ref.psgc, ref.names)
            locate_projects(con)
            by = placed["placed_by"]
            parts = [
                f"{by.get('coordinates', 0)} in a barangay",
                *([f"{by['municipal_waters']} in municipal waters"] if by.get("municipal_waters") else []),
                *([f"{by['labels']} by their labels only"] if by.get("labels") else []),
                *([f"{by['nowhere']} not placed"] if by.get("nowhere") else []),
            ]  # fmt: skip
            self.record(
                run,
                "Place the sites",
                "done" if placed["components"] else "warning",
                f"{plural(placed['components'], 'component')}: {', '.join(parts)}"
                if placed["components"]
                else "The record lists no components",
                {"placed": placed},
            )
            build_red_flags(con, ref.labels)
            card = self._card(con)
            con.close()
        card["data_gaps"] = data_gaps(run["record"])
        flags = card["red_flags"]
        codes = sorted({f["code"] for f in flags})
        run["work"] = {
            "record_done": True,
            "record": card,
            # which of DPWH's answers the draft is built from: public with it
            "record_sha256": run["import_sha256"],
            "documents_done": [],
        }
        self.record(
            run,
            "Check the record",
            "warning" if flags else "done",
            f"{plural(len(flags), 'red flag')}: {', '.join(codes)}" if flags else "No red flags",
            {"red_flags": flags},
        )

    @staticmethod
    def _raw(run: dict, folder: Path) -> RawSnapshot:
        """The imported record as a one-row raw table, with its provenance."""
        record = run["record"]
        reason = record.get("nysReason")
        row = record | {"nysReason": json.loads(reason) if isinstance(reason, str) else reason}
        source = folder / "record.json"
        source.write_text(json.dumps([row], default=str), encoding="utf-8")
        path = folder / "raw.parquet"
        columns = "{" + ", ".join(f"'{k}': '{v}'" for k, v in RAW_SCHEMA.items()) + "}"
        names = ", ".join(f'"{c}"' for c in RAW_COLUMNS)
        duckdb.execute(
            f"copy (select {names} from read_json('{source.as_posix()}', columns = {columns}, "
            f"format = 'array')) to '{path.as_posix()}' (format parquet)"
        )
        return RawSnapshot(
            path=path,
            source=f"api.transparency.dpwh.gov.ph (imported by an administrator, {run['contract_id']})",
            license=GOVERNMENT_WORK,
            url=API + run["contract_id"],
            retrieved_at=dt.datetime.fromisoformat(run["imported_at"]),
            sha256=run["import_sha256"],
        )  # fmt: skip

    @staticmethod
    def _card(con: duckdb.DuckDBPyConnection) -> dict:
        def rows(sql: str) -> list[dict]:
            cursor = con.execute(sql)
            names = [d[0] for d in cursor.description]
            return [dict(zip(names, r, strict=True)) for r in cursor.fetchall()]

        (project,) = rows(f"select {', '.join(PROJECT_FIELDS + PROVENANCE)} from projects")
        if "psgc_barangay" in {d[0] for d in con.execute("describe components").fetchall()}:
            sites = rows(f"select {', '.join(SITE_FIELDS)} from components order by position")
        else:  # before the sites are placed
            sites = []
        bidders = rows(f"select {', '.join(BIDDER_FIELDS)} from bidders order by position")
        return plain(project_record(project, sites, bidders))
