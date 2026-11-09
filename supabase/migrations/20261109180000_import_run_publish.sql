-- Import, run, review, and publish (A17, docs/specs/A17-import-run-publish.md; ADR 0028, 0029).
-- As before: one function per action, so the change and its audit entry are one transaction;
-- only service_role may call them (the API checks the staff member's role, the worker uses the
-- secret key); no schema named, so the same SQL builds the test schema.

-- Every contract ID in the current data, with the fingerprint of its record (packages/core
-- dpwh.py), loaded by the worker from the latest ledger snapshot. Imports are compared with it.
create table known_projects (
  contract_id text primary key,
  fingerprint text not null,
  snapshot_id text not null
);

-- Each uploaded file, kept unchanged in the private `imports` bucket.
create table imports (
  id bigint generated always as identity primary key,
  contract_id text not null,
  storage_path text not null,
  sha256 text not null,
  uploaded_by uuid references auth.users (id) on delete set null,
  uploaded_at timestamptz not null default now()
);
create index imports_contract_idx on imports (contract_id);

-- The working set: projects that go through the admin screen.
create table working_projects (
  contract_id text primary key check (contract_id ~ '^[A-Za-z0-9-]{1,40}$'),
  -- import: an uploaded record; current: a project already in the current data
  source text not null check (source in ('import', 'current')),
  comparison text not null check (comparison in ('new', 'changed', 'unchanged', 'current')),
  import_id bigint references imports (id) on delete set null,
  record jsonb, -- the imported record, flattened into the raw snapshot's columns
  description text,
  state text not null default 'ready'
    check (state in ('ready', 'queued', 'running', 'draft', 'failed', 'published')),
  -- The last run's result: {"entry": the card as published, "documents": [findings]}
  draft jsonb,
  added_by uuid references auth.users (id) on delete set null,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index working_projects_updated_idx on working_projects (updated_at desc);

-- Each run of a project, and its trail.
create table runs (
  id bigint generated always as identity primary key,
  contract_id text not null references working_projects (contract_id) on delete cascade,
  state text not null default 'queued' check (state in ('queued', 'running', 'done', 'failed')),
  requested_by uuid references auth.users (id) on delete set null,
  requested_at timestamptz not null default now(),
  worker text,
  started_at timestamptz,
  finished_at timestamptz,
  error text
);
create index runs_queued_idx on runs (requested_at, id) where state = 'queued';
create index runs_contract_idx on runs (contract_id, id desc);

create table run_steps (
  run_id bigint not null references runs (id) on delete cascade,
  position int not null,
  name text not null,
  status text not null check (status in ('done', 'warning', 'failed', 'skipped')),
  summary text not null,
  detail jsonb not null default '{}',
  finished_at timestamptz not null default now(),
  primary key (run_id, position)
);

-- Workers say they are there, so the admin screen can tell when none is running.
create table workers (
  name text primary key,
  seen_at timestamptz not null default now()
);

-- PDFs an admin opened in their own browser and uploaded, for links on bot-protected hosts.
create table uploaded_documents (
  contract_id text not null,
  doc_type text not null check (doc_type in
    ('contract_agreement', 'notice_of_award', 'notice_to_proceed', 'advertisement')),
  storage_path text not null,
  sha256 text not null,
  uploaded_by uuid references auth.users (id) on delete set null,
  uploaded_at timestamptz not null default now(),
  primary key (contract_id, doc_type)
);

-- Each red flag's review status, for staff.
create table flag_reviews (
  contract_id text not null,
  flag_key text not null check (length(flag_key) <= 200),
  status text not null check (status in ('new', 'reviewed', 'dismissed', 'escalated')),
  note text check (length(note) <= 1000),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz not null default now(),
  primary key (contract_id, flag_key)
);

-- Published projects: the card as the map shows it, places by PSA code (ADR 0029). Public.
create table published_projects (
  contract_id text primary key,
  entry jsonb not null,
  published_by uuid references auth.users (id) on delete set null,
  published_at timestamptz not null default now()
);

alter table known_projects enable row level security;
alter table imports enable row level security;
alter table working_projects enable row level security;
alter table runs enable row level security;
alter table run_steps enable row level security;
alter table workers enable row level security;
alter table uploaded_documents enable row level security;
alter table flag_reviews enable row level security;
alter table published_projects enable row level security;

revoke all on known_projects, imports, working_projects, runs, run_steps, workers,
  uploaded_documents, flag_reviews, published_projects from anon, authenticated;
grant select, insert, update, delete on known_projects, imports, working_projects, runs,
  run_steps, workers, uploaded_documents, flag_reviews, published_projects to service_role;
grant select on published_projects to anon, authenticated;
create policy published_projects_readable_by_everyone on published_projects
  for select to anon, authenticated
  using (true);

-- The worker loads the current data's fingerprints in batches.
create function load_known_projects(p_rows jsonb, p_snapshot_id text) returns int
language sql
as $$
  with incoming as (
    select r->>'contract_id' as contract_id, r->>'fingerprint' as fingerprint
    from jsonb_array_elements(p_rows) r
  ), upserted as (
    insert into known_projects (contract_id, fingerprint, snapshot_id)
    select contract_id, fingerprint, p_snapshot_id from incoming
    on conflict (contract_id) do update
      set fingerprint = excluded.fingerprint, snapshot_id = excluded.snapshot_id
    returning 1
  )
  select count(*)::int from upserted;
$$;

-- One imported record: kept, compared, and put in the working set (a project already there gets
-- the new record and starts over).
create function import_project(
  p_actor uuid,
  p_contract_id text,
  p_storage_path text,
  p_sha256 text,
  p_record jsonb,
  p_fingerprint text
) returns jsonb
language plpgsql
as $$
declare
  v_known text;
  v_comparison text;
  v_import bigint;
begin
  select fingerprint into v_known from known_projects where contract_id = p_contract_id;
  v_comparison := case
    when v_known is null then 'new'
    when v_known = p_fingerprint then 'unchanged'
    else 'changed' end;
  insert into imports (contract_id, storage_path, sha256, uploaded_by)
  values (p_contract_id, p_storage_path, p_sha256, p_actor)
  returning id into v_import;
  insert into working_projects
    (contract_id, source, comparison, import_id, record, description, state, added_by)
  values
    (p_contract_id, 'import', v_comparison, v_import, p_record, p_record->>'description',
     'ready', p_actor)
  on conflict (contract_id) do update
    set source = 'import', comparison = excluded.comparison, import_id = excluded.import_id,
        record = excluded.record, description = excluded.description,
        state = case when working_projects.state in ('queued', 'running')
                     then working_projects.state else 'ready' end,
        updated_at = now();
  insert into audit_log (actor, action, details)
  values (p_actor, 'import_project', jsonb_build_object(
    'contract_id', p_contract_id, 'import_id', v_import, 'sha256', p_sha256,
    'comparison', v_comparison));
  return jsonb_build_object('contract_id', p_contract_id, 'comparison', v_comparison);
end;
$$;

-- Projects already in the current data join the working set. Unknown IDs are returned, not added.
create function add_current_projects(p_actor uuid, p_ids text[]) returns jsonb
language plpgsql
as $$
declare
  v_added text[];
  v_unknown text[];
begin
  select coalesce(array_agg(i), '{}') into v_unknown
  from unnest(p_ids) i where not exists (select 1 from known_projects k where k.contract_id = i);
  with added as (
    insert into working_projects (contract_id, source, comparison, added_by)
    select k.contract_id, 'current', 'current', p_actor
    from known_projects k where k.contract_id = any (p_ids)
    on conflict (contract_id) do nothing
    returning contract_id
  )
  select coalesce(array_agg(contract_id), '{}') into v_added from added;
  if cardinality(v_added) > 0 then
    insert into audit_log (actor, action, details)
    values (p_actor, 'add_current_projects', jsonb_build_object('contract_ids', v_added));
  end if;
  return jsonb_build_object('added', to_jsonb(v_added), 'unknown', to_jsonb(v_unknown));
end;
$$;

-- The working set, most recently changed first, with whether a worker is there.
create function working_set() returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
          'contract_id', w.contract_id, 'source', w.source, 'comparison', w.comparison,
          'description', w.description, 'state', w.state, 'updated_at', w.updated_at,
          'red_flags', coalesce(jsonb_array_length(w.draft->'entry'->'record'->'red_flags'), 0)
            + coalesce((select sum(jsonb_array_length(d->'red_flags'))::int
                        from jsonb_array_elements(w.draft->'documents') d
                        where d->>'status' = 'read'), 0))
        order by w.updated_at desc, w.contract_id)
      from working_projects w), '[]'::jsonb),
    'worker_seen_at', (select max(seen_at) from workers));
$$;

-- Queue the ticked projects (not those already queued or running).
create function queue_runs(p_actor uuid, p_ids text[]) returns int
language plpgsql
as $$
declare
  v_ids text[];
begin
  with ready as (
    update working_projects set state = 'queued', updated_at = now()
    where contract_id = any (p_ids) and state not in ('queued', 'running')
    returning contract_id
  )
  select coalesce(array_agg(contract_id), '{}') into v_ids from ready;
  insert into runs (contract_id, requested_by) select i, p_actor from unnest(v_ids) i;
  if cardinality(v_ids) > 0 then
    insert into audit_log (actor, action, details)
    values (p_actor, 'queue_runs', jsonb_build_object('contract_ids', v_ids));
  end if;
  return cardinality(v_ids);
end;
$$;

-- The worker is there (called on every poll).
create function worker_heartbeat(p_worker text) returns void
language sql
as $$
  insert into workers (name, seen_at) values (p_worker, now())
  on conflict (name) do update set seen_at = now();
$$;

-- The next queued run, taken by one worker only.
create function claim_run(p_worker text) returns jsonb
language plpgsql
as $$
declare
  v_run runs;
  w working_projects;
begin
  perform worker_heartbeat(p_worker);
  select * into v_run from runs where state = 'queued'
  order by requested_at, id limit 1 for update skip locked;
  if v_run.id is null then
    return null;
  end if;
  update runs set state = 'running', worker = p_worker, started_at = now() where id = v_run.id;
  update working_projects set state = 'running', updated_at = now()
  where contract_id = v_run.contract_id
  returning * into w;
  return jsonb_build_object(
    'run_id', v_run.id, 'contract_id', w.contract_id, 'source', w.source,
    'comparison', w.comparison, 'record', w.record,
    'imported_at', (select uploaded_at from imports where id = w.import_id),
    'import_sha256', (select sha256 from imports where id = w.import_id),
    'uploaded_documents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'doc_type', u.doc_type, 'storage_path', u.storage_path, 'sha256', u.sha256,
        'uploaded_at', u.uploaded_at))
      from uploaded_documents u where u.contract_id = w.contract_id), '[]'::jsonb));
end;
$$;

create function add_run_step(
  p_run_id bigint,
  p_position int,
  p_name text,
  p_status text,
  p_summary text,
  p_detail jsonb
) returns void
language sql
as $$
  insert into run_steps (run_id, position, name, status, summary, detail)
  values (p_run_id, p_position, p_name, p_status, p_summary, coalesce(p_detail, '{}'))
  on conflict (run_id, position) do update
    set name = excluded.name, status = excluded.status, summary = excluded.summary,
        detail = excluded.detail, finished_at = now();
$$;

-- A run ends: its draft (or the reason it failed). A failed run keeps the earlier draft.
create function finish_run(p_run_id bigint, p_draft jsonb, p_error text) returns void
language plpgsql
as $$
declare
  v_contract text;
begin
  update runs set state = case when p_error is null then 'done' else 'failed' end,
                  finished_at = now(), error = p_error
  where id = p_run_id
  returning contract_id into v_contract;
  update working_projects
  set state = case when p_error is null then 'draft' else 'failed' end,
      draft = coalesce(p_draft, draft),
      description = coalesce(p_draft->'entry'->'record'->>'description', description),
      updated_at = now()
  where contract_id = v_contract;
end;
$$;

-- One project in the working set: its latest run with the trail, the draft, the reviews.
create function working_project(p_contract_id text) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'contract_id', w.contract_id, 'source', w.source, 'comparison', w.comparison,
    'description', w.description, 'state', w.state, 'draft', w.draft,
    'updated_at', w.updated_at,
    'published_at', (select published_at from published_projects p
                     where p.contract_id = w.contract_id),
    'run', (
      select jsonb_build_object(
        'id', r.id, 'state', r.state, 'requested_at', r.requested_at,
        'started_at', r.started_at, 'finished_at', r.finished_at, 'error', r.error,
        'steps', coalesce((
          select jsonb_agg(jsonb_build_object(
              'position', s.position, 'name', s.name, 'status', s.status,
              'summary', s.summary, 'detail', s.detail, 'finished_at', s.finished_at)
            order by s.position)
          from run_steps s where s.run_id = r.id), '[]'::jsonb))
      from runs r where r.contract_id = w.contract_id order by r.id desc limit 1),
    'reviews', coalesce((
      select jsonb_object_agg(f.flag_key, jsonb_build_object(
        'status', f.status, 'note', f.note, 'reviewed_at', f.reviewed_at,
        'reviewed_by', (select email from staff s where s.user_id = f.reviewed_by)))
      from flag_reviews f where f.contract_id = w.contract_id), '{}'::jsonb),
    'uploaded_documents', coalesce((
      select jsonb_agg(u.doc_type) from uploaded_documents u
      where u.contract_id = w.contract_id), '[]'::jsonb),
    'worker_seen_at', (select max(seen_at) from workers))
  from working_projects w where w.contract_id = p_contract_id;
$$;

create function upload_document(
  p_actor uuid,
  p_contract_id text,
  p_doc_type text,
  p_storage_path text,
  p_sha256 text
) returns void
language plpgsql
as $$
begin
  insert into uploaded_documents (contract_id, doc_type, storage_path, sha256, uploaded_by)
  values (p_contract_id, p_doc_type, p_storage_path, p_sha256, p_actor)
  on conflict (contract_id, doc_type) do update
    set storage_path = excluded.storage_path, sha256 = excluded.sha256,
        uploaded_by = excluded.uploaded_by, uploaded_at = now();
  insert into audit_log (actor, action, details)
  values (p_actor, 'upload_document', jsonb_build_object(
    'contract_id', p_contract_id, 'doc_type', p_doc_type, 'sha256', p_sha256));
end;
$$;

create function review_flag(
  p_actor uuid,
  p_contract_id text,
  p_flag_key text,
  p_status text,
  p_note text
) returns void
language plpgsql
as $$
begin
  insert into flag_reviews (contract_id, flag_key, status, note, reviewed_by)
  values (p_contract_id, p_flag_key, p_status, nullif(p_note, ''), p_actor)
  on conflict (contract_id, flag_key) do update
    set status = excluded.status, note = excluded.note, reviewed_by = excluded.reviewed_by,
        reviewed_at = now();
  insert into audit_log (actor, action, details)
  values (p_actor, 'review_flag', jsonb_build_object(
    'contract_id', p_contract_id, 'flag_key', p_flag_key, 'status', p_status));
end;
$$;

-- Publish a draft: the card to published_projects, its read documents to document_findings.
create function publish_project(p_actor uuid, p_contract_id text) returns boolean
language plpgsql
as $$
declare
  w working_projects;
begin
  select * into w from working_projects where contract_id = p_contract_id for update;
  if w.contract_id is null or w.draft is null or w.state not in ('draft', 'published') then
    return false;
  end if;
  insert into published_projects (contract_id, entry, published_by)
  values (p_contract_id, w.draft->'entry', p_actor)
  on conflict (contract_id) do update
    set entry = excluded.entry, published_by = excluded.published_by, published_at = now();
  insert into document_findings
    (contract_id, doc_type, url, retrieved_at, sha256, status, text_source, reader, facts,
     red_flags, checked_at)
  select p_contract_id, d->>'doc_type', d->>'url', (d->>'retrieved_at')::timestamptz,
         d->>'sha256', d->>'status', d->>'text_source', d->>'reader',
         coalesce(d->'facts', '{}'::jsonb), coalesce(d->'red_flags', '[]'::jsonb),
         coalesce((d->>'checked_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(w.draft->'documents', '[]'::jsonb)) d
  where d->>'status' in ('read', 'unreadable', 'abstained')
  on conflict (contract_id, doc_type) do update
    set url = excluded.url, retrieved_at = excluded.retrieved_at, sha256 = excluded.sha256,
        status = excluded.status, text_source = excluded.text_source, reader = excluded.reader,
        facts = excluded.facts, red_flags = excluded.red_flags, checked_at = excluded.checked_at;
  update working_projects set state = 'published', updated_at = now()
  where contract_id = p_contract_id;
  insert into audit_log (actor, action, details)
  values (p_actor, 'publish_project', jsonb_build_object('contract_id', p_contract_id));
  return true;
end;
$$;

revoke execute on function load_known_projects(jsonb, text), import_project(uuid, text, text, text, jsonb, text),
  add_current_projects(uuid, text[]), working_set(), queue_runs(uuid, text[]),
  worker_heartbeat(text), claim_run(text),
  add_run_step(bigint, int, text, text, text, jsonb), finish_run(bigint, jsonb, text),
  working_project(text), upload_document(uuid, text, text, text, text),
  review_flag(uuid, text, text, text, text), publish_project(uuid, text)
  from public, anon, authenticated;
grant execute on function load_known_projects(jsonb, text), import_project(uuid, text, text, text, jsonb, text),
  add_current_projects(uuid, text[]), working_set(), queue_runs(uuid, text[]),
  worker_heartbeat(text), claim_run(text),
  add_run_step(bigint, int, text, text, text, jsonb), finish_run(bigint, jsonb, text),
  working_project(text), upload_document(uuid, text, text, text, text),
  review_flag(uuid, text, text, text, text), publish_project(uuid, text)
  to service_role;
