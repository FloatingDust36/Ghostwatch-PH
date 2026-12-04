-- A mark is Accepted or Dismissed, and only what was accepted of the AI's work goes public: its
-- findings on the record, the satellite check, and now its findings in the documents too. The
-- facts read from the documents are no longer marked right or wrong (ADR 0067).

alter table flag_reviews drop constraint flag_reviews_status_check;
update flag_reviews set status = 'accepted' where status = 'reviewed';
alter table flag_reviews add constraint flag_reviews_status_check
  check (status in ('new', 'accepted', 'dismissed'));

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
        where r.contract_id = p_contract_id and r.flag_key = f->>'key' and r.status = 'accepted')
    ), '[]'::jsonb));
  end if;
  if jsonb_typeof(v_entry->'record'->'satellite') = 'object' and not exists (
    select 1 from flag_reviews r
    where r.contract_id = p_contract_id
      and r.flag_key = v_entry->'record'->'satellite'->>'key' and r.status = 'accepted'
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
         coalesce(d->'facts', '{}'::jsonb),
         -- a finding's key is its document, its code, and its place in the list
         coalesce((
           select jsonb_agg(f.flag order by f.place)
           from jsonb_array_elements(coalesce(d->'red_flags', '[]'::jsonb))
             with ordinality as f (flag, place)
           where exists (
             select 1 from flag_reviews r
             where r.contract_id = p_contract_id and r.status = 'accepted'
               and r.flag_key =
                 (d->>'doc_type') || ':' || (f.flag->>'code') || ':' || (f.place - 1))
         ), '[]'::jsonb),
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
  end if;
end;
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
    'uploaded_documents', coalesce((
      select jsonb_agg(u.doc_type) from uploaded_documents u
      where u.contract_id = w.contract_id), '[]'::jsonb),
    'worker_seen_at', (select max(seen_at) from workers))
  from working_projects w where w.contract_id = p_contract_id;
$$;

drop function if exists check_fact(uuid, text, text, text, text);
drop table fact_checks;
