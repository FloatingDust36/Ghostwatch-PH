-- Every project is one row, whether it came from the Hugging Face file or from a fetch (A19,
-- ADR 0079, ADR 0080). The public columns hold what was last published; a changed project's newest
-- record waits beside them in `waiting_record` until it is published again.

create table projects (
  contract_id text primary key check (contract_id ~ '^[A-Za-z0-9-]{1,40}$'),
  -- The project's place in the map's files, given when it is first published and never changed.
  position integer unique check (position >= 0),
  status text not null check (status in ('fetched', 'processed', 'published')),
  source text not null check (source in ('huggingface', 'dpwh')),
  -- The newest record received: its fingerprint, and when it was retrieved.
  fingerprint text not null,
  retrieved_at timestamptz not null,
  -- That newest record as received, kept only while it differs from the published one.
  waiting_record text,
  -- What the public sees. Null until the project is first published.
  published_at timestamptz,
  published_fingerprint text,
  published_retrieved_at timestamptz,
  -- The published record as received, kept only for a project published after a fetch; the first
  -- load's records are in the map's source-records files.
  published_record text,
  -- The published values the map's point files hold.
  award real,
  red_flags integer,
  band smallint,
  category_group smallint,
  project_status smallint,
  description text
);
alter table projects enable row level security;
revoke all on projects from anon, authenticated;
grant select, insert, update, delete on projects to service_role;
-- The browser reads only the published columns, and only of a published project.
grant select (contract_id, position, published_at, published_retrieved_at, published_record, award,
  red_flags, band, category_group, project_status, description) on projects to anon, authenticated;
create policy projects_published_are_public on projects
  for select to anon, authenticated
  using (published_at is not null);

-- The published project's components, one row each, in the map's sites order.
create table project_sites (
  contract_id text not null references projects (contract_id) on delete cascade,
  position smallint not null check (position >= 0),
  longitude real,
  latitude real,
  barangay integer not null,
  municipality integer not null,
  province smallint not null,
  region smallint not null,
  water smallint not null,
  primary key (contract_id, position)
);
alter table project_sites enable row level security;
revoke all on project_sites from anon, authenticated;
grant select, insert, update, delete on project_sites to service_role;
grant select on project_sites to anon, authenticated;
create policy project_sites_are_public on project_sites
  for select to anon, authenticated
  using (true);
