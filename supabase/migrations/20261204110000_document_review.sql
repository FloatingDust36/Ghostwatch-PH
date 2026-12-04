-- Each document is reviewed from its pages (ADR 0070): a finding has its own key, and only the
-- accepted ones are published with the document.

create or replace function accepted_findings(p_contract_id text, p_findings jsonb) returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(f.finding order by f.place), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p_findings, '[]'::jsonb))
    with ordinality as f (finding, place)
  where exists (
    select 1 from flag_reviews r
    where r.contract_id = p_contract_id and r.flag_key = f.finding->>'key'
      and r.status = 'accepted');
$$;
revoke execute on function accepted_findings(text, jsonb) from public, anon, authenticated;
grant execute on function accepted_findings(text, jsonb) to service_role;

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
