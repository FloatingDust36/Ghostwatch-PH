-- Every project in the working set is a record DPWH gave (a fetch, or an import of it): the way to
-- add a project straight from the map's data, with no record, is gone, and with it the column that
-- told the two apart (ADR 0062).

delete from working_projects where source = 'current';

drop function if exists add_current_projects(uuid, text[]);
drop function if exists claim_run(text);

create or replace function import_project(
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
    (contract_id, comparison, import_id, record, description, state, added_by, changes)
  values
    (p_contract_id, v_comparison, v_import, p_record, p_record->>'description',
     'ready', p_actor, p_changes)
  on conflict (contract_id) do update
    set comparison = excluded.comparison, import_id = excluded.import_id,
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

create or replace function run_for_step(p_run_id bigint) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'run_id', r.id, 'state', r.state, 'contract_id', r.contract_id, 'work', r.work,
    'comparison', w.comparison, 'record', w.record,
    'imported_at', (select uploaded_at from imports where id = w.import_id),
    'import_sha256', (select sha256 from imports where id = w.import_id),
    'steps', (select count(*) from run_steps s where s.run_id = r.id),
    'uploaded_documents', coalesce((
      select jsonb_object_agg(u.doc_type, jsonb_build_object(
        'storage_path', u.storage_path, 'sha256', u.sha256, 'uploaded_at', u.uploaded_at))
      from uploaded_documents u where u.contract_id = r.contract_id), '{}'::jsonb))
  from runs r join working_projects w using (contract_id)
  where r.id = p_run_id;
$$;

create or replace function working_project(p_contract_id text) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'contract_id', w.contract_id, 'comparison', w.comparison,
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
    'fact_checks', coalesce((
      select jsonb_object_agg(c.doc_type || ':' || c.fact, c.verdict)
      from fact_checks c where c.contract_id = w.contract_id), '{}'::jsonb),
    'uploaded_documents', coalesce((
      select jsonb_agg(u.doc_type) from uploaded_documents u
      where u.contract_id = w.contract_id), '[]'::jsonb),
    'worker_seen_at', (select max(seen_at) from workers))
  from working_projects w where w.contract_id = p_contract_id;
$$;

create or replace function working_set() returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
          'contract_id', w.contract_id, 'comparison', w.comparison,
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

alter table working_projects drop column source;
alter table working_projects drop constraint working_projects_comparison_check;
alter table working_projects add constraint working_projects_comparison_check
  check (comparison in ('new', 'changed', 'unchanged'));
