-- DPWH's answer behind a published project goes public with it, so its card can show the record
-- exactly as received (ADR 0077). Kept as text: the same names, values, and order.

create table published_records (
  contract_id text primary key references published_projects (contract_id) on delete cascade,
  record text not null
);
alter table published_records enable row level security;
revoke all on published_records from anon, authenticated;
grant select, insert, update, delete on published_records to service_role;
grant select on published_records to anon, authenticated;
create policy published_records_readable_by_everyone on published_records
  for select to anon, authenticated
  using (true);

drop function publish_project(uuid, text);

create function publish_project(p_actor uuid, p_contract_id text, p_record text default null)
returns boolean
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
  insert into published_projects (contract_id, entry, published_by)
  values (p_contract_id, v_entry, p_actor)
  on conflict (contract_id) do update
    set entry = excluded.entry, published_by = excluded.published_by, published_at = now();
  -- DPWH's answer behind this version, or none at all: never an earlier version's.
  if p_record is null then
    delete from published_records where contract_id = p_contract_id;
  else
    insert into published_records (contract_id, record) values (p_contract_id, p_record)
    on conflict (contract_id) do update set record = excluded.record;
  end if;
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
