-- Reports, their history and photos, the moderated public copies, staff, and the audit trail.
-- Spec: docs/specs/A12-B8-reports.md. ADR 0026: a report is public only after moderation.
--
-- No schema is named here: the same SQL builds the real tables (public) and the API tests' own
-- copy (test), by search_path. Only FastAPI writes to these tables; the public can read the
-- published copies and nothing else (row-level security and grants below).

create type report_status as enum ('received', 'under_review', 'published', 'not_published', 'closed');
create type report_kind as enum ('not_built', 'unfinished', 'poor_quality', 'abandoned', 'other');
create type staff_role as enum ('investigator', 'administrator');

-- A report as sent. Never public.
create table reports (
  id bigint generated always as identity primary key,
  -- HMAC-SHA256 of the tracking code: the code itself is never stored.
  code_hash text not null unique,
  body text not null check (char_length(body) between 20 and 4000),
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  -- The place as the reporter saw it named ("Brgy. Atlag, Malolos City, Bulacan").
  place_name text check (char_length(place_name) <= 200),
  -- A DPWH contract ID, when the reporter knew the project.
  contract_id text check (contract_id ~ '^[A-Za-z0-9-]{1,40}$'),
  kind report_kind,
  status report_status not null default 'received',
  -- HMAC-SHA256 of the sender's network address, for the spam limits only.
  source_hash text not null,
  created_at timestamptz not null default now()
);
create index reports_status_created_idx on reports (status, created_at);
create index reports_source_created_idx on reports (source_hash, created_at);
create index reports_contract_idx on reports (contract_id);

-- Photos as sent (location data already removed), in the private bucket. Never public.
create table report_photos (
  id bigint generated always as identity primary key,
  report_id bigint not null references reports (id) on delete cascade,
  position smallint not null check (position between 1 and 3),
  storage_path text not null,
  content_type text not null check (content_type in ('image/jpeg', 'image/png')),
  unique (report_id, position)
);

-- Each report's history, as the reporter sees it on /track.
create table report_events (
  id bigint generated always as identity primary key,
  report_id bigint not null references reports (id) on delete cascade,
  status report_status not null,
  -- Shown to the reporter (why it wasn't published, for instance).
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);
create index report_events_report_idx on report_events (report_id, created_at);

-- The moderated copy: what the public feed shows. The only table the public can read.
create table published_reports (
  report_id bigint primary key references reports (id) on delete cascade,
  body text not null check (char_length(body) between 20 and 4000),
  latitude double precision not null,
  longitude double precision not null,
  place_name text,
  contract_id text,
  kind report_kind,
  -- Paths in the public photo bucket, of the photos the moderator chose.
  photo_paths text[] not null default '{}',
  published_at timestamptz not null default now()
);
create index published_reports_contract_idx on published_reports (contract_id);
create index published_reports_published_idx on published_reports (published_at desc);

-- Who is staff. Accounts are Supabase Auth users, invited by an administrator.
create table staff (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  role staff_role not null,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Every staff action: who, what, which report, when (B9).
create table audit_log (
  id bigint generated always as identity primary key,
  actor uuid references auth.users (id) on delete set null,
  action text not null,
  report_id bigint references reports (id) on delete set null,
  details jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create index audit_log_created_idx on audit_log (created_at desc);
create index audit_log_actor_idx on audit_log (actor);
create index audit_log_report_idx on audit_log (report_id);

-- Row-level security on every table. Only published_reports has a policy, so Supabase's API gives
-- the public (anon) and signed-in users (authenticated) nothing else. FastAPI connects as the
-- database owner and enforces the staff rules itself.
alter table reports enable row level security;
alter table report_photos enable row level security;
alter table report_events enable row level security;
alter table published_reports enable row level security;
alter table staff enable row level security;
alter table audit_log enable row level security;

revoke all on reports, report_photos, report_events, published_reports, staff, audit_log
  from anon, authenticated;
grant select on published_reports to anon, authenticated;

create policy published_reports_readable_by_everyone on published_reports
  for select to anon, authenticated
  using (true);
