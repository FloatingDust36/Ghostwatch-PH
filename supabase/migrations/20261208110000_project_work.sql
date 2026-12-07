-- The review state of a project in progress is `project_work` (A19, ADR 0079): the fetched record,
-- its draft, what changed, its photos and its run state, one row per project. What was published
-- (the fingerprint, DPWH's record) is read from `projects`, not kept twice.

alter table working_projects rename to project_work;

-- Every function that named the old table now names the new one.
do $$
declare
  r record;
begin
  for r in
    select pg_get_functiondef(p.oid) as def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = current_schema() and p.prokind = 'f' and p.prosrc like '%working_projects%'
  loop
    execute replace(r.def, 'working_projects', 'project_work');
  end loop;
end;
$$;

-- A published project coming back: a PDF uploaded for a document whose link has since changed is
-- of the old document.
create or replace function import_project(
  p_actor uuid, p_contract_id text, p_storage_path text, p_sha256 text, p_record jsonb,
  p_fingerprint text, p_changes jsonb default '[]'::jsonb)
returns jsonb
language plpgsql
as $$
declare
  v_comparison text;
  v_import bigint;
begin
  v_comparison := judge_record(p_contract_id, p_fingerprint);
  insert into imports (contract_id, storage_path, sha256, uploaded_by)
  values (p_contract_id, p_storage_path, p_sha256, p_actor)
  returning id into v_import;
  delete from uploaded_documents u
  using projects p,
    (values ('contract_agreement', 'contractAgreement'), ('notice_of_award', 'noticeOfAward'),
            ('notice_to_proceed', 'noticeToProceed'), ('advertisement', 'advertisement'))
      as link (doc_type, field)
  where u.contract_id = p_contract_id and p.contract_id = p_contract_id
    and link.doc_type = u.doc_type and p.published_record is not null
    and (p.published_record::jsonb->>link.field) is distinct from (p_record->>link.field);
  insert into project_work
    (contract_id, comparison, import_id, record, fingerprint, description, state, added_by,
     changes)
  values
    (p_contract_id, v_comparison, v_import, p_record, p_fingerprint, p_record->>'description',
     'ready', p_actor, p_changes)
  on conflict (contract_id) do update
    set comparison = excluded.comparison, import_id = excluded.import_id,
        record = excluded.record, fingerprint = excluded.fingerprint,
        description = excluded.description, changes = excluded.changes,
        state = case when project_work.state in ('queued', 'running')
                     then project_work.state else 'ready' end,
        draft = case when project_work.state in ('queued', 'running')
                     then project_work.draft end,
        updated_at = now();
  insert into audit_log (actor, action, details)
  values (p_actor, 'import_project', jsonb_build_object(
    'contract_id', p_contract_id, 'import_id', v_import, 'sha256', p_sha256,
    'comparison', v_comparison));
  return jsonb_build_object('contract_id', p_contract_id, 'comparison', v_comparison);
end;
$$;

create or replace function run_for_step(p_run_id bigint)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'run_id', r.id, 'state', r.state, 'contract_id', r.contract_id, 'work', r.work,
    'comparison', w.comparison, 'record', w.record,
    'published_record', (select published_record::jsonb from projects p
                         where p.contract_id = r.contract_id),
    'photos', w.photos,
    'imported_at', (select uploaded_at from imports where id = w.import_id),
    'import_sha256', (select sha256 from imports where id = w.import_id),
    'steps', (select count(*) from run_steps s where s.run_id = r.id),
    'uploaded_documents', coalesce((
      select jsonb_object_agg(u.doc_type, jsonb_build_object(
        'storage_path', u.storage_path, 'sha256', u.sha256, 'uploaded_at', u.uploaded_at))
      from uploaded_documents u where u.contract_id = r.contract_id), '{}'::jsonb))
  from runs r join project_work w using (contract_id)
  where r.id = p_run_id;
$$;

-- Publishing keeps DPWH's record in the project's row, and no longer in the work row. (It no longer
-- sets a status: a project with a row is published.)
create or replace function publish_project(p_actor uuid, p_contract_id text, p_record text default null)
returns boolean
language plpgsql
as $$
declare
  w project_work;
  v_entry jsonb;
  v_findings jsonb;
  v_retrieved timestamptz;
begin
  select * into w from project_work where contract_id = p_contract_id for update;
  if w.contract_id is null or w.draft is null or w.state not in ('draft', 'published') then
    return false;
  end if;
  v_entry := w.draft->'entry';
  if jsonb_typeof(v_entry->'record'->'ai_review') = 'array' then
    v_entry := jsonb_set(v_entry, '{record,ai_review}',
      accepted_findings(p_contract_id, v_entry->'record'->'ai_review'));
  end if;
  -- The photos go public only with a finding that was accepted.
  if jsonb_typeof(v_entry->'record'->'photo_review') = 'object' then
    v_findings := accepted_findings(p_contract_id, v_entry->'record'->'photo_review'->'findings');
    v_entry := jsonb_set(v_entry, '{record,photo_review}',
      case when jsonb_array_length(v_findings) = 0 then 'null'::jsonb
      else jsonb_set(v_entry->'record'->'photo_review', '{findings}', v_findings) end);
  end if;
  v_retrieved := coalesce((v_entry->'record'->>'retrieved_at')::timestamptz, now());
  -- Two publishes at once must not hand out the same position.
  perform pg_advisory_xact_lock(hashtext('projects.position'));
  insert into projects
    (contract_id, position, source, fingerprint, retrieved_at, published_at,
     published_fingerprint, published_retrieved_at, published_record, published_entry, description)
  values
    (p_contract_id, (select coalesce(max(position), -1) + 1 from projects), 'dpwh',
     coalesce(w.fingerprint, ''), v_retrieved, now(), coalesce(w.fingerprint, ''), v_retrieved,
     coalesce(p_record, w.record::text), v_entry, v_entry->'record'->>'description')
  on conflict (contract_id) do update
    set fingerprint = excluded.fingerprint,
        retrieved_at = excluded.retrieved_at, published_at = now(),
        published_fingerprint = excluded.published_fingerprint,
        published_retrieved_at = excluded.published_retrieved_at,
        published_record = excluded.published_record, published_entry = excluded.published_entry,
        description = excluded.description,
        position = coalesce(projects.position, excluded.position);
  insert into document_findings
    (contract_id, doc_type, url, retrieved_at, sha256, status, text_source, reader, facts,
     red_flags, checked_at)
  select p_contract_id, d->>'doc_type', d->>'url', (d->>'retrieved_at')::timestamptz,
         d->>'sha256', d->>'status', d->>'text_source', d->>'reader', '{}'::jsonb,
         accepted_findings(p_contract_id, d->'red_flags'),
         coalesce((d->>'checked_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(w.draft->'documents', '[]'::jsonb)) d
  where d->>'status' in ('read', 'unreadable', 'abstained')
  on conflict (contract_id, doc_type) do update
    set url = excluded.url, retrieved_at = excluded.retrieved_at, sha256 = excluded.sha256,
        status = excluded.status, text_source = excluded.text_source, reader = excluded.reader,
        facts = excluded.facts, red_flags = excluded.red_flags, checked_at = excluded.checked_at;
  update project_work set state = 'published', updated_at = now() where contract_id = p_contract_id;
  insert into audit_log (actor, action, details)
  values (p_actor, 'publish_project', jsonb_build_object('contract_id', p_contract_id));
  return true;
end;
$$;
revoke execute on function publish_project(uuid, text, text) from public, anon, authenticated;
grant execute on function publish_project(uuid, text, text) to service_role;

alter table project_work drop column published_record, drop column published_fingerprint;

-- A row of `projects` is a published project: where a project stands before that is `project_work`'s
-- state, so the table keeps no status and no waiting record of its own.
alter table projects drop column status, drop column waiting_record;
