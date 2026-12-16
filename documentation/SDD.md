# Software Design Document: GhostWatch PH

Describes the design as built. What the system must do is in the
[Software Requirements Specification](SRS.md).

## 1. System Architecture

```mermaid
flowchart LR
    subgraph SOURCES ["Sources"]
        DPWH["<b>DPWH</b><br/>records, photos"]
        DOCS["<b>Document host</b><br/>contract PDFs"]
        GEO["<b>NAMRIA, PSA</b><br/>boundaries, codes"]
    end
    PIPE["<b>Pipeline</b><br/>Python, DuckDB"]
    subgraph CF ["Cloudflare"]
        WEB["<b>Website</b><br/>React app and map files"]
        WORKER["<b>Worker</b><br/>passes DPWH requests"]
    end
    API["<b>API on Render</b><br/>FastAPI"]
    SB[("<b>Supabase</b><br/>Postgres, Auth,<br/>Storage, Realtime")]
    AI["<b>Groq, OpenRouter</b><br/>free models"]
    USER(["<b>Browser</b>"])

    GEO --> PIPE
    PIPE --> WEB
    PIPE --> SB
    USER <--> WEB
    USER <--> API
    USER <--> WORKER
    WORKER <--> DPWH
    API --> DOCS
    API <--> SB
    API <--> AI
    SB -->|"live updates, published reports"| USER
    SB -->|"daily build call"| API

    classDef src fill:#e5e7eb,stroke:#4b5563,color:#111827
    classDef app fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef ai fill:#fef3c7,stroke:#b45309,color:#0f172a
    classDef people fill:#fce7f3,stroke:#be185d,color:#0f172a
    class DPWH,DOCS,GEO,SB src
    class PIPE,WEB,WORKER,API app
    class AI ai
    class USER people
```

| Decision | Reason |
| --- | --- |
| The public map is mostly static files | Browsing puts little load on the database, which keeps it on free tiers |
| The browser drives long work (fetching, processing runs, OCR) | No separate worker machine to run or pay for |
| The API never calls DPWH itself | Requests go through the site's Worker from the administrator's page |
| The API reaches Supabase over HTTPS | No direct database connection is needed |

## 2. Data Design

### 2.1 Main Tables

| Group | Table | Holds |
| --- | --- | --- |
| Projects | `projects` | One row per project: band, red flags, published record |
| | `project_sites` | One row per component: coordinates and place codes |
| | `map_builds` | Each daily build of the map's files |
| Reports | `reports` | Reports as sent, with status and suggested project |
| | `report_photos`, `report_events` | Photos and status history |
| | `published_reports` | The public copy made by a reviewer |
| Updating | `fetches`, `imports` | Each fetch from DPWH and the answers kept |
| | `project_work` | A fetched project and its draft |
| | `runs`, `run_steps` | Processing runs and each step's result |
| | `uploaded_documents`, `flag_reviews` | Uploaded PDFs, and accept or reject marks |
| | `document_findings`, `document_copies` | Published document findings and the files they rest on |
| People | `staff`, `watcher_applications` | Watchers and applications |
| | `audit_log`, `errors`, `ghost_counts` | Actions, failures, and Ghost's daily counts |

```mermaid
erDiagram
    projects ||--o{ project_sites : has
    projects ||--o{ document_copies : keeps
    reports ||--o{ report_photos : has
    reports ||--o{ report_events : has
    reports ||--o| published_reports : becomes
    imports ||--o{ project_work : supplies
    project_work ||--o{ runs : processed_by
    runs ||--o{ run_steps : records
```

### 2.2 File Storage

| Bucket | Public | Holds |
| --- | --- | --- |
| `report-originals` | No | Photos as received, cleaned of hidden data |
| `report-photos` | Yes | Photos of published reports |
| `uploaded-documents` | No | PDFs administrators upload |
| `document-copies` | No | Documents behind published findings |
| `imports` | No | DPWH answers |
| `map` | Yes | Daily changes to the map's files |
| `bulk`, `reference` | No | Data needed to rebuild, and place names |

### 2.3 Data Flow: Building the Map

```mermaid
flowchart LR
    R["<b>DPWH records</b>"] --> L["<b>Ledger</b><br/>projects, bidders,<br/>components"]
    G["<b>Boundaries</b>"] --> L
    L --> F["<b>Red flag rules</b>"]
    F --> S["<b>Snapshot</b><br/>Parquet, versioned"]
    S --> P["<b>Map files</b><br/>served by the website"]

    classDef data fill:#e5e7eb,stroke:#4b5563,color:#111827
    classDef step fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    class R,G data
    class L,F,S,P step
```

A component is placed from its own coordinates, using the barangay shape that contains them. In
the water, close to land, it takes the nearest barangay. Without coordinates, or far out at sea, it
counts in the province or region its own record names.

## 3. Component Design

| Component | Folder | Responsibility |
| --- | --- | --- |
| Website | `apps/web` | Map, table, reports, Ghost's tools, watcher screens, OCR |
| Worker | `apps/web/worker` | Passes keyed requests to DPWH |
| API | `apps/api` | Reports, tracking, moderation, accounts, runs, AI reviews, map builds |
| Pipeline | `apps/pipeline` | Places, ledger, map files, first load into Supabase |
| Core | `packages/core` | Record checks, document reading, AI model chain, map format |

The website uses React, TypeScript, TanStack Router, MapLibre GL and deck.gl. Applications never
import from each other; shared code lives in `packages/core`.

### 3.1 Processing a Project

```mermaid
flowchart LR
    A["<b>Record</b><br/>rules"] --> B["<b>Record review</b><br/>AI"]
    B --> C["<b>Photo review</b><br/>AI"]
    C --> D["<b>Documents</b><br/>AI, OCR for scans"]
    D --> E["<b>Draft</b>"]
    E --> H["<b>Administrator</b><br/>accept, reject, publish"]

    classDef rules fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef ai fill:#fef3c7,stroke:#b45309,color:#0f172a
    classDef people fill:#fce7f3,stroke:#be185d,color:#0f172a
    class A,E rules
    class B,C,D ai
    class H people
```

Each step is one request, saved as it finishes, so another page can resume the run. A long
document is read at its start and end, and then at pages the model asks for, within a page budget.

### 3.2 AI Model Chain

Models are tried in a fixed order. One that is rate limited, slow, failing or returns unusable
output is rested and the next is tried. If none can answer, the caller does without. Text from
documents is marked off as data rather than instructions, and every finding is checked against its
source.

### 3.3 Matching a Report to a Project

Candidates are projects with a site near the pin, looking farther out if none is close, scored
by distance and by words shared with the description. A project the reporter named is the match.
Otherwise one is suggested only if clearly ahead.

## 4. Interface Design

### 4.1 Screens

| Address | Screen |
| --- | --- |
| `/` | Home |
| `/map` | Map, table and published reports |
| `/report`, `/track` | Send and follow a report |
| `/become-a-watcher` | Apply |
| `/watchers` | Reports to review, projects, team, audit log, errors |

### 4.2 API Endpoints

| Group | Endpoints | Who |
| --- | --- | --- |
| Reports | `POST /reports`, `GET /track/{code}`, `POST /track` | Anyone |
| Applications | `POST /watcher-applications`, `GET /watcher-applications/{code}` | Anyone |
| Ghost | `GET /ghost/tools`, `POST /ghost/step` | Anyone |
| Documents | `GET /documents/{contract_id}/{doc_type}/pages/{index}` | Anyone |
| Moderation | `/staff/session`, `/staff/queue`, `/staff/reports/…` | Watchers |
| Administration | `/staff/applications/…`, `/staff/members/…`, `/staff/audit`, `/staff/errors` | Administrators |
| Projects | `/staff/projects/…`, `/staff/runs/…`, `/staff/dpwh/fetches` | Administrators |
| Fetching | `/dpwh/fetch/…` | Holder of a short-lived fetch key |
| System | `GET /health`, `POST /internal/map-build` | Host, scheduler |

### 4.3 Security Design

```mermaid
flowchart LR
    W(["<b>Watcher</b>"]) -->|"email, password"| AUTH["<b>Supabase Auth</b>"]
    AUTH -->|"signed token"| W
    W -->|"request with token"| API["<b>API</b><br/>check signature,<br/>look up role"]
    API -->|"secret key"| DB[("<b>Database</b><br/>row level security")]
    V(["<b>Visitor</b>"]) -->|"public key:<br/>published data only"| DB

    classDef people fill:#fce7f3,stroke:#be185d,color:#0f172a
    classDef app fill:#dbeafe,stroke:#1d4ed8,color:#0f172a
    classDef data fill:#e5e7eb,stroke:#4b5563,color:#111827
    class W,V people
    class API,AUTH app
    class DB data
```

Unhandled errors are recorded in the `errors` table and sent to no outside service.

## 5. Deployment

| Part | Host | How it is released |
| --- | --- | --- |
| Website, map files, Worker | Cloudflare Workers | Built and uploaded by the developer |
| API | Render, from the `Dockerfile` | Automatically on a push to `main` |
| Database, sign-in, files | Supabase | Migrations in `supabase/migrations` |
| Daily map build | Supabase scheduler | Once a day, when a published project is waiting |

Every push and pull request runs lint, format, type and unit checks in GitHub Actions. Tests that
need the live database or a browser are run by the developer.
