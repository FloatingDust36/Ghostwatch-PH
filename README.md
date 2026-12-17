# GhostWatch PH

A website for looking into the public works projects of the Department of Public Works and Highways
(DPWH) in the Philippines. It puts them on a 3D map, flags what is missing or inconsistent in their
records, and lets anyone report what they see on the ground.

> **GhostWatch never concludes that fraud occurred.** It shows what is worth a closer look, and a
> person makes the judgment.

Live site: **https://www.ghostwatchph.workers.dev**

![The map of the Philippines with DPWH projects grouped into hexagons, colored by how their red flags compare with the national rate](.github/images/map-country.png)

> Software Development course final project, built by a solo developer.

## What It Does

- **Maps every project.** Zoom from the whole country to a barangay, search, filter, or read the
  same projects as a table.
- **Checks every record** with fixed rules, and explains each red flag in plain words.
- **Takes anonymous reports** with a pin and photos, followed by a tracking code. A report is public
  only after a reviewer has moderated it.
- **Reviews chosen projects with AI**: the record, DPWH's photos, and contract documents. A finding
  is published only after an administrator accepts it.
- **Answers questions** through Ghost, an AI guide that can also operate the map.
- **Takes updates.** An administrator fetches new and changed records from DPWH, and the
  map is rebuilt daily.

![Project columns at barangay level](.github/images/map-barangay.png)

Zoomed in, each part of a project is its own column. A column's color shows whether the project has
any red flag, and its height grows with the number of kinds of red flag.

## Red Flags

A project is flagged for things such as a single bidder, a winning price at or very near the
budget ceiling, a completion date before the start date, coordinates that contradict the province
written beside them, or a started project with no photos. A red flag is not proof of wrongdoing,
and many have ordinary explanations. The full list is in the
[requirements](documentation/SRS.md#33-red-flags).

## How It Is Built

```mermaid
flowchart LR
    DPWH["<b>DPWH records</b>"]
    PIPE["<b>Pipeline</b><br/>Python, DuckDB"]
    WEB["<b>Website</b><br/>React, MapLibre, deck.gl"]
    API["<b>API</b><br/>FastAPI"]
    SB[("<b>Supabase</b><br/>Postgres, Auth, Storage")]
    AI["<b>Free AI models</b><br/>Groq, OpenRouter"]

    DPWH --> PIPE --> WEB
    PIPE --> SB
    WEB <--> API
    API <--> SB
    API <--> AI

    classDef data fill:#e5e7eb,stroke:#4b5563,color:#111827
    classDef app fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef ai fill:#fef3c7,stroke:#b45309,color:#0f172a
    class DPWH,SB data
    class PIPE,WEB,API app
    class AI ai
```

| Part | Technology | Host |
| --- | --- | --- |
| Website | React, TypeScript, Vite, TanStack Router, MapLibre GL, deck.gl | Cloudflare |
| API | Python, FastAPI | Render |
| Pipeline | Python, DuckDB | Run by the developer |
| Database, sign-in, files | Supabase (Postgres) | Supabase |
| Tests | pytest, Vitest, Playwright | GitHub Actions runs those that need no live services |

Most of the map is served as prepared static files. Only what was published since the last
rebuild, and citizen reports, are read from the database.

## Documentation

| Document | What is in it |
| --- | --- |
| [Software Requirements Specification](documentation/SRS.md) | What the system does, and its privacy, security and reliability requirements |
| [Software Design Document](documentation/SDD.md) | Architecture, data design, components, API endpoints, security and deployment |

## Repository Layout

```
apps/
    web/        the website, and the Worker that passes requests to DPWH
    api/        reports, moderation, processing runs, AI reviews, daily map build
    pipeline/   places, the project ledger, the map's files
packages/
    core/       record checks, document reading, the AI model chain
supabase/
    migrations/ database schema and functions
```

## Running It Locally

Needs [uv](https://docs.astral.sh/uv/), Node and [pnpm](https://pnpm.io/).

```bash
uv sync --all-packages
pnpm --dir apps/web install
```

Checks that need no accounts:

```bash
uv run ruff check .
uv run mypy
uv run pytest packages/core/tests apps/pipeline/tests
pnpm --dir apps/web test
pnpm --dir apps/web typecheck
pnpm --dir apps/web lint
```

Running the whole system needs your own Supabase project and AI provider accounts.

## Data Sources

| Data | Source | Terms |
| --- | --- | --- |
| Project records | BetterGov.PH's copy of DPWH's transparency data | CC0-1.0 |
| New and changed records | DPWH Transparency API | Public government data (RA 8293, sec. 176) |
| Contract documents | Links inside the records | Government works (RA 8293, sec. 176) |
| Barangay boundaries | NAMRIA and PSA, published by OCHA | CC BY-IGO 3.0 |
| Place names and codes | Philippine Standard Geographic Code, PSA | Credited to PSA |

## Privacy

- Citizen report content is personal data under the Data Privacy Act (RA 10173). The original is
  visible only to watchers. A reviewer edits the text and leaves out photos that identify anyone.
- AI never reads citizen reports.
- The AI providers receive public records and documents, and what a visitor types to Ghost. Their
  own data terms apply.

## Limits

GhostWatch has no machine learning risk score, does not compare projects or contractors with each
other, and has not measured how often a red flag points to a real problem.

## License

[MIT](LICENSE) © 2026 John Peter Pestaño
