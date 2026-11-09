"""Read the next contract documents in the queue and save what they show (A14).

    uv run --package ghostwatch-pipeline python -m ghostwatch_pipeline.documents --limit 50

Resumable: documents already read are skipped. Stops cleanly when a host refuses (hard rule 1) or
when every free model is at its limit (it abstains on that document and resumes on the next run).
"""

import argparse
import logging
import re
import sys
from pathlib import Path

from ghostwatch_pipeline.documents.ai import AllBusy, Chain
from ghostwatch_pipeline.documents.compare import compare, load_records
from ghostwatch_pipeline.documents.config import DOCUMENTS
from ghostwatch_pipeline.documents.extract import extract
from ghostwatch_pipeline.documents.fetch import Fetcher, Refused, Unavailable
from ghostwatch_pipeline.documents.sources import queue
from ghostwatch_pipeline.documents.store import Finding, Store
from ghostwatch_pipeline.documents.text import Unreadable, read
from ghostwatch_pipeline.paths import PUBLIC, SNAPSHOTS


def latest(folder: Path) -> Path:
    versions = [p for p in folder.iterdir() if re.fullmatch(r"v\d+", p.name)]
    if not versions:
        sys.exit(f"Nothing in {folder}: build it first (see CLAUDE.md's commands)")
    return max(versions, key=lambda p: int(p.name[1:]))


def unreadable(doc, why: str, **known) -> Finding:
    flag = {"code": "doc_unreadable", "field": None, "value": None, "found": why, "quote": None}
    return Finding(doc.contract_id, doc.doc_type, doc.url, "unreadable", red_flags=[flag], **known)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--limit", type=int, default=50, help="documents to read in this run")
    parser.add_argument("--schema", default="public", help="Supabase schema (test for trying)")
    parser.add_argument("--contract", action="append", help="only this project (repeatable)")
    args = parser.parse_args()
    logging.disable(logging.INFO)  # RapidOCR's model-loading chatter

    snapshot, places = latest(SNAPSHOTS), latest(PUBLIC) / "places.json"
    store = Store(args.schema)
    done = store.done()
    docs = [
        d
        for d in queue(snapshot)
        if (d.contract_id, d.doc_type) not in done
        and (not args.contract or d.contract_id in args.contract)
    ][: args.limit]
    if not docs:
        print("Nothing left to read.")
        return
    records = load_records(snapshot, places, sorted({d.contract_id for d in docs}))
    fetcher, chain = Fetcher(DOCUMENTS), Chain()
    counts = {"read": 0, "unreadable": 0, "flags": 0}
    print(f"Reading {len(docs)} documents (snapshot {snapshot.name}, schema {args.schema})")

    for n, doc in enumerate(docs, 1):
        label = f"[{n}/{len(docs)}] {doc.contract_id} {doc.doc_type}"
        try:
            fetched = fetcher.get(doc)
        except Refused as error:
            print(f"{label}: the host refused ({error}); stopping, never working around it.")
            break
        except Unavailable as error:
            store.save(unreadable(doc, str(error)))
            counts["unreadable"] += 1
            print(f"{label}: unreadable ({error})")
            continue
        known = {"retrieved_at": fetched.retrieved_at, "sha256": fetched.sha256}
        try:
            text, source = read(fetched.path)
        except Unreadable as error:
            store.save(unreadable(doc, str(error), **known))
            counts["unreadable"] += 1
            print(f"{label}: unreadable ({error})")
            continue
        try:
            facts, reader = extract(chain, text)
        except AllBusy as error:
            store.save(Finding(doc.contract_id, doc.doc_type, doc.url, "abstained", **known))
            print(
                f"{label}: every free model is at its limit ({error}); stopping until the next run."
            )
            break
        flags = compare(doc.doc_type, facts, text, records[doc.contract_id], places)
        store.save(
            Finding(
                doc.contract_id,
                doc.doc_type,
                doc.url,
                "read",
                text_source=source,
                reader=reader,
                facts=facts,
                red_flags=flags,
                **known,
            )
        )
        counts["read"] += 1
        counts["flags"] += len(flags)
        codes = ", ".join(f["code"] for f in flags) or "no disagreement"
        print(f"{label}: {len(facts)} facts ({source}, {reader}): {codes}")

    print(
        f"Done: {counts['read']} read, {counts['unreadable']} unreadable, "
        f"{counts['flags']} document red flags."
    )


if __name__ == "__main__":
    main()
