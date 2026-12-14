# GhostWatch PH

An AI system that surfaces likely **ghost projects** — public works that were funded but are
non-existent, unbuilt, incomplete, or misrepresented — across **all Philippine public
infrastructure**: roughly 248,000 DPWH projects in every category, nationwide.

It turns scattered public records into ranked, evidence-cited leads: it scores every project for risk
from its procurement record, reads high-risk projects' own contract documents with an LLM, matches
citizen reports to the right project, and presents the result on a public 3D map.

> **GhostWatch never concludes that fraud occurred.** Every output is a lead with its evidence
> attached, and a person always makes the final call.

Live site: **https://www.ghostwatchph.workers.dev**

![The public map of GhostWatch PH: every DPWH project in the Philippines, binned into hexagons and colored by risk band](.github/images/map-country.png)

> Software Development course final project, built by a solo developer. The 2025 flood-control
> scandal is the catalyst case; the system is deliberately not limited to it.

## The Gap It Fills

Several government systems already check whether projects physically exist — the PhilSA–DPWH
satellite partnership, the DPWH Transparency Portal, Project DIME, and Sumbong sa Pangulo. None of
them automate the three things GhostWatch does:

1. **Triage of citizen reports.** Sumbong sa Pangulo received 20,078 reports in three months.
   They are free text, code-switched Tagalog, English and Bisaya, vague on location ("yung tulay
   malapit sa palengke"), heavily duplicated, and partly malicious. Matching one to the right
   project among ~248,000 is an open entity-resolution, geocoding and multimodal problem.
2. **Reading the projects' own paperwork at scale**, to find documents that contradict the
   database, contradict each other, or look fabricated.
3. **Ranking the entire national portfolio**, rather than a single program.

## Scope

| Category | Projects |
| --- | --- |
| Buildings and Facilities | 91,345 |
| Roads | 87,524 |
| Flood Control and Drainage | 33,866 |
| Bridges | 12,558 |
| Water Provision and Storage | 6,745 |
| Other and program-coded | ~16,000 |

The risk engine is category-agnostic — the same procurement fields exist for every category. All peer
comparisons are computed **within the same category and region**, so a road's cost per meter is never
compared with a building's.

## How It Works

Two pipelines that converge, then the human-facing surfaces.

```mermaid
flowchart TD
    subgraph BATCH ["Records pipeline · batch"]
        R0["<b>Ingest</b><br/>~248k project records"]
        R1["<b>Risk-score every project</b><br/>procurement red flags"]
        R2["<b>Read contract documents</b><br/>high-risk subset only"]
    end

    subgraph LIVE ["Reports pipeline · live"]
        P3["<b>Citizen submits a report</b><br/>anonymous"]
        P4["<b>Read the form</b><br/>pin, project named, photos"]
        P5{"<b>Match it to<br/>a project?</b>"}
        Q["<b>Unmatched queue</b><br/>a person decides"]
    end

    F["<b>Fusion</b><br/>combine the three kinds of evidence"]
    K["<b>Rank every project</b>"]
    D["<b>Dossiers for the top leads</b>"]
    I["<b>Reviewer decides</b>"]
    M["<b>Public 3D map</b>"]

    R0 --> R1
    R1 -->|"high-risk subset"| R2
    R1 -->|"risk scores"| F
    R2 -->|"document red flags"| F
    P3 --> P4 --> P5
    P5 -->|"matched"| F
    P5 -->|"unsure: abstain"| Q
    F --> K
    K -->|"top leads"| D --> I
    K -->|"every project"| M

    classDef rules fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef llm fill:#fef3c7,stroke:#b45309,color:#0f172a
    classDef math fill:#dcfce7,stroke:#15803d,color:#0f172a
    classDef people fill:#fce7f3,stroke:#be185d,color:#0f172a
    class R0,R1,P3,P4,P5 rules
    class R2,D llm
    class F,K math
    class Q,I,M people
    style BATCH fill:none,stroke:#94a3b8,stroke-dasharray:6 4
    style LIVE fill:none,stroke:#94a3b8,stroke-dasharray:6 4
```

Blue = deterministic rules · amber = LLM · green = statistics · pink = people.

**The LLM is confined to unstructured evidence.** It reads contract documents and writes dossiers.
Classical statistics and rules handle every number: risk scores, peer comparisons, the map's bands,
hex-bins and counts. An LLM is never used for tabular anomaly detection, where classical methods are
more accurate, cheaper and explainable — and it never reads a citizen report.

![The same map at barangay level, each project drawn as a 3D hexagonal column](.github/images/map-barangay.png)

Zoom in and each hex-bin resolves into the individual projects inside it. A column's **color is its
risk band**, and its **height grows with the number of kinds of red flag** in its procurement record
— so a tall red column is a project carrying several different problems at once, not simply an
expensive one.

## Division of Work

| Layer | What it does | LLM |
| --- | --- | --- |
| L0 · Data foundation | Ingestion, normalization, place resolution, entity resolution | none |
| L1 · Structural risk | Procurement red flags, contractor network graph | none |
| L2 · Document intelligence | Reads contract PDFs, cross-checks them against the record | core |
| L3 · Report understanding | Photo checks, report-to-project matching by rules | none |
| L4 · Corroboration and fusion | Combines records, documents and reports; ranks | none |
| L5 · Dossier generation | Evidence brief for the top leads | constrained |
| L6 · Review and surfaces | Access control, reviewer console, public 3D map | none |

## Who Uses It

| User | Access | What they do |
| --- | --- | --- |
| Public | No account | Browse the 3D map, project records, risk bands and the red flags behind them; read the moderated report feed; submit reports **anonymously** and follow them with a tracking code |
| Reviewer | Authenticated | Work the ranked queue, read dossiers, record dispositions |
| Administrator | Authenticated, elevated | Manage roles and thresholds, run imports, read the audit log |

## Tech Stack

Chosen for a solo developer on **free or free-tier services only**.

| Concern | Choice |
| --- | --- |
| Pipeline compute | DuckDB and pandas, embedded, no server |
| Serving database | Supabase (Postgres + PostGIS), with Row Level Security |
| Public map data | Static files on a CDN |
| Backend | FastAPI |
| Frontend | React + Vite + TypeScript, TanStack Router, CSS Modules, Motion |
| Map | MapLibre GL JS + deck.gl, GPU column and hexagon layers, OpenFreeMap basemap |
| Document reading | Free LLM API providers, chained, with data retention denied |
| Tests | pytest, Vitest + Testing Library, Playwright |
| Hosting | Cloudflare (site and map data), Render (API), Supabase (database, auth, storage) |

## Repository Layout

A uv workspace. `apps/` are things that run or deploy on their own; `packages/` is shared code that
apps import. One Python lockfile for all of them. `apps/web` sits outside the uv workspace and is
managed by pnpm.

```
apps/
    pipeline/   ghostwatch_pipeline   batch jobs, the map's public data
    api/        ghostwatch_api        FastAPI: reports, staff, admin runs
    web/                              React + Vite + TypeScript
packages/
    core/       ghostwatch_core       DPWH records, ledger checks, document reading
supabase/
    migrations/                       database schema, functions and policies
```

Apps never import from each other; anything two of them need lives in `packages/core`. Each member
keeps its tests in its own `tests/` folder.

## Running It Locally

Python is managed by [uv](https://docs.astral.sh/uv/) and the web app by
[pnpm](https://pnpm.io/). Both are pinned.

```bash
uv sync --all-packages          # Python workspace
pnpm --dir apps/web install     # web app
```

Checks:

```bash
uv run pytest                   # Python tests
uv run ruff check .             # lint
pnpm --dir apps/web test        # unit and component tests
pnpm --dir apps/web typecheck
pnpm --dir apps/web lint
```

The pipeline, the API and the deployed site each need their own Supabase project and accounts with
the AI providers, so a fresh clone runs the test suites but not the full system.

## Data Sources

Only public-domain or openly licensed data is used, and every record carries its source and the date
it was retrieved. Access controls and bot protection are never circumvented.

| Source | Holder | License |
| --- | --- | --- |
| `bettergovph/dpwh-transparency-data` | BetterGov.PH, via Hugging Face | CC0-1.0 |
| DPWH Transparency API | DPWH | Public government data (RA 8293 sec. 176) |
| Contract documents linked inside the records | Government works | No copyright (RA 8293 sec. 176) |
| Subnational administrative boundaries (`cod-ab-phl`) | NAMRIA and PSA, published by OCHA on HDX | CC BY-IGO 3.0 |
| Philippine Standard Geographic Code | Philippine Statistics Authority | Source acknowledged |

## Ethics and Safeguards

> A system that falsely accuses an innocent contractor is worse than a system that flags nothing.

That principle drives the design:

- **No output names or labels an individual as fraudulent.** Contractor names appear only as part of
  the public contract record.
- **The system abstains** at every decision point where the evidence is too weak, and hands off to a
  person instead of guessing.
- **Every finding cites what it rests on.** A score without its sources is not shippable.
- **Citizen report content is personal data** under the Data Privacy Act (RA 10173). A report reaches
  the public feed only after a reviewer removes names of private persons, faces, house and plate
  numbers, and anything identifying the reporter. The original stays visible to authenticated
  reviewers only.
- **Reporting is anonymous**, and stays that way. Abuse is handled by rate limiting and campaign
  detection, never by identity.
- **Scores are calibrated**, so a confidence value means the same thing every time.

## License

[MIT](LICENSE) © 2026 John Peter Pestaño
