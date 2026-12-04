-- A mark is Reviewed (it holds up) or Dismissed. Escalated meant the same as Reviewed and sent
-- nothing to anyone (ADR 0065).

update flag_reviews set status = 'reviewed' where status = 'escalated';
alter table flag_reviews drop constraint flag_reviews_status_check;
alter table flag_reviews add constraint flag_reviews_status_check
  check (status in ('new', 'reviewed', 'dismissed'));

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
          and r.status = 'reviewed')
    ), '[]'::jsonb));
  end if;
  if jsonb_typeof(v_entry->'record'->'satellite') = 'object' and not exists (
    select 1 from flag_reviews r
    where r.contract_id = p_contract_id
      and r.flag_key = v_entry->'record'->'satellite'->>'key'
      and r.status = 'reviewed'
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
