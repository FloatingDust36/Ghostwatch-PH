-- Publishing writes the `projects` row instead of published_projects and published_records (A19,
-- ADR 0079). A project published from the admin screen keeps its card entry and DPWH's record in
-- the row, and takes the next free position in the map's files if it has none. The map's point
-- values (award, red_flags, band, ...) of such a project are filled in by the map's build, which
-- reads the entry; until then the browser merges the entry over the map's files.

alter table projects add column published_entry jsonb;
grant select (published_entry) on projects to anon, authenticated;

create or replace function working_project(p_contract_id text)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'contract_id', w.contract_id, 'comparison', w.comparison,
    'description', w.description, 'state', w.state, 'draft', w.draft,
    'updated_at', w.updated_at,
    'published_at', (select published_at from projects p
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

create or replace function publish_project(p_actor uuid, p_contract_id text, p_record text default null)
returns boolean
language plpgsql
as $$
declare
  w working_projects;
  v_entry jsonb;
  v_findings jsonb;
  v_retrieved timestamptz;
begin
  select * into w from working_projects where contract_id = p_contract_id for update;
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
  -- DPWH's answer behind this version, or none at all: never an earlier version's.
  insert into projects
    (contract_id, position, status, source, fingerprint, retrieved_at, published_at,
     published_fingerprint, published_retrieved_at, published_record, published_entry, description)
  values
    (p_contract_id, (select coalesce(max(position), -1) + 1 from projects), 'published', 'dpwh',
     coalesce(w.fingerprint, ''), v_retrieved, now(), coalesce(w.fingerprint, ''), v_retrieved,
     p_record, v_entry, v_entry->'record'->>'description')
  on conflict (contract_id) do update
    set status = 'published', fingerprint = excluded.fingerprint,
        retrieved_at = excluded.retrieved_at, waiting_record = null, published_at = now(),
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
  update working_projects
  set state = 'published', published_record = record, published_fingerprint = fingerprint,
      updated_at = now()
  where contract_id = p_contract_id;
  insert into audit_log (actor, action, details)
  values (p_actor, 'publish_project', jsonb_build_object('contract_id', p_contract_id));
  return true;
end;
$$;
revoke execute on function publish_project(uuid, text, text) from public, anon, authenticated;
grant execute on function publish_project(uuid, text, text) to service_role;
