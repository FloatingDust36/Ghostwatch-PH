-- A published project comes back when DPWH changes it again (ADR 0063): publishing keeps the
-- record it published as the project's comparison point, ahead of the map's own data (so loading
-- new fingerprints can't undo it). A new draft starts unmarked: marks were made on the draft
-- before it, and an AI finding or a satellite check at the same place may say something else.

alter table working_projects
  add column fingerprint text,           -- of `record`
  add column published_record jsonb,     -- the record behind what is on the map now
  add column published_fingerprint text; -- of `published_record`

create or replace function judge_record(p_contract_id text, p_fingerprint text) returns text
language sql stable
as $$
  select case
    when x.known is null then 'new'
    when x.known = p_fingerprint then 'unchanged'
    else 'changed' end
  from (
    select coalesce(
      (select published_fingerprint from working_projects where contract_id = p_contract_id),
      (select fingerprint from known_projects where contract_id = p_contract_id)) as known
  ) x;
$$;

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
  v_comparison text;
  v_import bigint;
begin
  v_comparison := judge_record(p_contract_id, p_fingerprint);
  insert into imports (contract_id, storage_path, sha256, uploaded_by)
  values (p_contract_id, p_storage_path, p_sha256, p_actor)
  returning id into v_import;
  -- A published project coming back: a PDF uploaded for a document whose link has since changed
  -- is of the old document.
  delete from uploaded_documents u
  using working_projects w,
    (values ('contract_agreement', 'contractAgreement'), ('notice_of_award', 'noticeOfAward'),
            ('notice_to_proceed', 'noticeToProceed'), ('advertisement', 'advertisement'))
      as link (doc_type, field)
  where u.contract_id = p_contract_id and w.contract_id = p_contract_id
    and link.doc_type = u.doc_type and w.published_record is not null
    and (w.published_record->>link.field) is distinct from (p_record->>link.field);
  insert into working_projects
    (contract_id, comparison, import_id, record, fingerprint, description, state, added_by,
     changes)
  values
    (p_contract_id, v_comparison, v_import, p_record, p_fingerprint, p_record->>'description',
     'ready', p_actor, p_changes)
  on conflict (contract_id) do update
    set comparison = excluded.comparison, import_id = excluded.import_id,
        record = excluded.record, fingerprint = excluded.fingerprint,
        description = excluded.description, changes = excluded.changes,
        state = case when working_projects.state in ('queued', 'running')
                     then working_projects.state else 'ready' end,
        draft = case when working_projects.state in ('queued', 'running')
                     then working_projects.draft end,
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
    'comparison', w.comparison, 'record', w.record, 'published_record', w.published_record,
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

create or replace function finish_run(p_run_id bigint, p_draft jsonb, p_error text) returns void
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
  if p_draft is not null then
    delete from flag_reviews where contract_id = v_contract;
    delete from fact_checks where contract_id = v_contract;
  end if;
end;
$$;

create or replace function publish_project(p_actor uuid, p_contract_id text) returns boolean
language plpgsql
as $$
declare
  w working_projects;
  v_entry jsonb;
begin
  select * into w from working_projects where contract_id = p_contract_id for update;
  if w.contract_id is null or w.draft is null or w.state not in ('draft', 'published') then
    return false;
  end if;
  v_entry := w.draft->'entry';
  if jsonb_typeof(v_entry->'record'->'ai_review') = 'array' then
    v_entry := jsonb_set(v_entry, '{record,ai_review}', coalesce((
      select jsonb_agg(f)
      from jsonb_array_elements(v_entry->'record'->'ai_review') f
      where exists (
        select 1 from flag_reviews r
        where r.contract_id = p_contract_id and r.flag_key = f->>'key'
          and r.status in ('reviewed', 'escalated'))
    ), '[]'::jsonb));
  end if;
  if jsonb_typeof(v_entry->'record'->'satellite') = 'object' and not exists (
    select 1 from flag_reviews r
    where r.contract_id = p_contract_id
      and r.flag_key = v_entry->'record'->'satellite'->>'key'
      and r.status in ('reviewed', 'escalated')
  ) then
    v_entry := jsonb_set(v_entry, '{record,satellite}', 'null'::jsonb);
  end if;
  insert into published_projects (contract_id, entry, published_by)
  values (p_contract_id, v_entry, p_actor)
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
  update working_projects
  set state = 'published', published_record = record, published_fingerprint = fingerprint,
      updated_at = now()
  where contract_id = p_contract_id;
  insert into audit_log (actor, action, details)
  values (p_actor, 'publish_project', jsonb_build_object('contract_id', p_contract_id));
  return true;
end;
$$;
