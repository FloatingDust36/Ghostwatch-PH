-- DPWH's photos in place of the satellite check (ADR 0069): the fetch keeps a listed project's
-- photo list, a run's photo step reviews them, and only accepted findings are published.

alter table working_projects add column photos jsonb; -- DPWH's photo list, as the fetch read it

create or replace function set_photos(p_contract_id text, p_photos jsonb) returns boolean
language plpgsql
as $$
begin
  update working_projects set photos = p_photos
  where contract_id = p_contract_id and state = 'ready';
  return found;
end;
$$;
revoke execute on function set_photos(text, jsonb) from public, anon, authenticated;
grant execute on function set_photos(text, jsonb) to service_role;

-- A record fetched again has its photo list read again.
create or replace function forget_photos() returns trigger
language plpgsql
as $$
begin
  if new.record is distinct from old.record then
    new.photos := null;
  end if;
  return new;
end;
$$;
create trigger working_projects_forget_photos before update of record on working_projects
  for each row execute function forget_photos();

create or replace function run_for_step(p_run_id bigint) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'run_id', r.id, 'state', r.state, 'contract_id', r.contract_id, 'work', r.work,
    'comparison', w.comparison, 'record', w.record, 'published_record', w.published_record,
    'photos', w.photos,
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

create or replace function publish_project(p_actor uuid, p_contract_id text) returns boolean
language plpgsql
as $$
declare
  w working_projects;
  v_entry jsonb;
  v_findings jsonb;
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
  -- The photos go public only with a finding that was accepted.
  if jsonb_typeof(v_entry->'record'->'photo_review') = 'object' then
    v_findings := coalesce((
      select jsonb_agg(f)
      from jsonb_array_elements(v_entry->'record'->'photo_review'->'findings') f
      where exists (
        select 1 from flag_reviews r
        where r.contract_id = p_contract_id and r.flag_key = f->>'key' and r.status = 'accepted')
    ), '[]'::jsonb);
    v_entry := jsonb_set(v_entry, '{record,photo_review}',
      case when jsonb_array_length(v_findings) = 0 then 'null'::jsonb
      else jsonb_set(v_entry->'record'->'photo_review', '{findings}', v_findings) end);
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
