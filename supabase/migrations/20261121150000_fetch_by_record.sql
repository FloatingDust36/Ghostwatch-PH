-- The fetch decides by each project's full record (ADR 0053): the tool reads a list page for its
-- contract IDs, fetches each project's record, and only a record that is new or changed joins the
-- Import Project list, with what changed. Saved-file import is gone.

alter table working_projects add column changes jsonb not null default '[]'::jsonb;
alter table fetches add column checked int not null default 0;

-- import_project, with what changed (field labels, or "New to the map").
drop function import_project(uuid, text, text, text, jsonb, text);
create function import_project(
  p_actor uuid,
  p_contract_id text,
  p_storage_path text,
  p_sha256 text,
  p_record jsonb,
  p_fingerprint text,
  p_changes jsonb default '[]'::jsonb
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
    (contract_id, source, comparison, import_id, record, description, state, added_by, changes)
  values
    (p_contract_id, 'import', v_comparison, v_import, p_record, p_record->>'description',
     'ready', p_actor, p_changes)
  on conflict (contract_id) do update
    set source = 'import', comparison = excluded.comparison, import_id = excluded.import_id,
        record = excluded.record, description = excluded.description, changes = excluded.changes,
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

-- Is this record new, changed, or unchanged against the map's data (and the working set)?
create or replace function judge_record(p_contract_id text, p_fingerprint text) returns text
language sql
stable
as $$
  select case
    when k.contract_id is null then 'new'
    when k.fingerprint = p_fingerprint then 'unchanged'
    else 'changed' end
  from (select 1) x
  left join known_projects k on k.contract_id = p_contract_id;
$$;

-- A list page seen: which of its projects to fetch whole (never checked, or whose list summary has
-- moved since the last check). Counts the page once.
create or replace function fetch_page(
  p_fetch bigint, p_page int, p_total_pages int, p_total_projects int, p_rows jsonb
) returns jsonb
language plpgsql
as $$
declare
  v_check text[];
begin
  select coalesce(array_agg(i.contract_id), '{}') into v_check
  from (
    select r->>'contract_id' as contract_id, r->>'fingerprint' as fingerprint
    from jsonb_array_elements(p_rows) r
  ) i
  left join dpwh_summaries s on s.contract_id = i.contract_id
  where s.contract_id is null or s.fingerprint <> i.fingerprint;

  update fetches set
    read = read + case when p_page > last_page then jsonb_array_length(p_rows) else 0 end,
    last_page = greatest(last_page, p_page),
    total_pages = p_total_pages,
    total_projects = p_total_projects,
    last_at = now(),
    stopped = null
  where id = p_fetch;
  return jsonb_build_object('fetch', to_jsonb(v_check));
end;
$$;

-- A project's record checked: its summary is now the one seen, and the fetch's counts move.
create or replace function fetch_checked(
  p_fetch bigint, p_contract_id text, p_fingerprint text, p_comparison text
) returns void
language sql
as $$
  insert into dpwh_summaries (contract_id, fingerprint, seen_at)
  values (p_contract_id, p_fingerprint, now())
  on conflict (contract_id) do update set fingerprint = excluded.fingerprint, seen_at = now();
  update fetches set
    checked = checked + 1,
    new = new + (p_comparison = 'new')::int,
    changed = changed + (p_comparison = 'changed')::int,
    unchanged = unchanged + (p_comparison = 'unchanged')::int,
    imported = imported + (p_comparison <> 'unchanged')::int,
    last_at = now()
  where id = p_fetch;
$$;

drop function fetch_imported(bigint, text, text);

-- working_set also says what changed.
create or replace function working_set() returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
          'contract_id', w.contract_id, 'source', w.source, 'comparison', w.comparison,
          'description', w.description, 'state', w.state, 'updated_at', w.updated_at,
          'changes', w.changes,
          'red_flags', coalesce(jsonb_array_length(w.draft->'entry'->'record'->'red_flags'), 0)
            + coalesce((select sum(jsonb_array_length(d->'red_flags'))::int
                        from jsonb_array_elements(w.draft->'documents') d
                        where d->>'status' = 'read'), 0))
        order by w.updated_at desc, w.contract_id)
      from working_projects w), '[]'::jsonb),
    'worker_seen_at', (select max(seen_at) from workers));
$$;

-- Only the API's service role calls these.
revoke execute on function import_project(uuid, text, text, text, jsonb, text, jsonb),
  judge_record(text, text), fetch_page(bigint, int, int, int, jsonb),
  fetch_checked(bigint, text, text, text), start_fetch(uuid, text, timestamptz),
  fetch_for_key(text), fetch_stopped(bigint, text), latest_fetch()
  from public, anon, authenticated;
grant execute on function import_project(uuid, text, text, text, jsonb, text, jsonb),
  judge_record(text, text), fetch_page(bigint, int, int, int, jsonb),
  fetch_checked(bigint, text, text, text), start_fetch(uuid, text, timestamptz),
  fetch_for_key(text), fetch_stopped(bigint, text), latest_fetch()
  to service_role;

-- A new fetch carries on from the last one (its page and counts), unless that one finished: the
-- tool connects by itself each time it runs, and should resume where it stopped.
create or replace function start_fetch(p_actor uuid, p_key_hash text, p_expires_at timestamptz)
returns bigint
language plpgsql
as $$
declare
  v_id bigint;
  v fetches;
begin
  select * into v from fetches order by id desc limit 1;
  if v.id is not null and coalesce(v.stopped, '') not like 'Done%' then
    insert into fetches (key_hash, started_by, expires_at, last_page, total_pages, total_projects,
                         read, checked, new, changed, unchanged, imported)
    values (p_key_hash, p_actor, p_expires_at, v.last_page, v.total_pages, v.total_projects,
            v.read, v.checked, v.new, v.changed, v.unchanged, v.imported)
    returning id into v_id;
  else
    insert into fetches (key_hash, started_by, expires_at)
    values (p_key_hash, p_actor, p_expires_at)
    returning id into v_id;
  end if;
  insert into audit_log (actor, action, details)
  values (p_actor, 'start_fetch', jsonb_build_object('fetch_id', v_id));
  return v_id;
end;
$$;
