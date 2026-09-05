# GhostWatch PH

An AI system that detects and surfaces likely **ghost projects** (non-existent, unbuilt, or
anomalous) across **all Philippine public infrastructure** — roads, buildings, flood control,
bridges, water systems, and more (~248,000 projects).

It turns scattered public data into ranked, evidence-backed investigative leads: it scores every
project for corruption risk from procurement records, reads high-risk projects' actual contract
documents with AI, understands and matches citizen reports to projects, and presents the results on a
public 3D risk map. **It produces leads for human review — it never asserts guilt.**

> Course final project — Software Development. The 2025 flood-control scandal is the catalyst case;
> the system is deliberately not limited to it.

## Documents

| Document | What it is |
| --- | --- |
| [PROJECT_BRIEF.md](PROJECT_BRIEF.md) | Positioning, architecture (L0–L6), evaluation plan, data sources, phasing |
| [FEATURES.md](FEATURES.md) | Full feature specification (core + supporting) |
| [SPIKE_FINDINGS.md](SPIKE_FINDINGS.md) | Data feasibility study — what the real dataset contains |

The formal **SRS** and **SDD** deliverables are maintained separately as `.docx`.

## Architecture at a glance

Two pipelines that converge, then human-facing surfaces:

- **Records pipeline** (no AI where it isn't needed): ingest → metadata risk scoring → AI document
  intelligence on the flagged subset.
- **Reports pipeline**: understand citizen reports → match to projects → abstain when unsure.
- **Fusion → ranking → cited dossiers → public 3D map + investigator console.**

The LLM/vision model reads only unstructured evidence (documents, reports); classical ML handles the
numbers.

## Status

Design complete; entering development. See `PROJECT_BRIEF.md` §5 for the phase plan.

## Data & ethics

Uses only public-domain / openly licensed data; access controls are never circumvented. Citizen
report content is treated as personal data under the Data Privacy Act (RA 10173). No output publicly
names an individual as fraudulent.
