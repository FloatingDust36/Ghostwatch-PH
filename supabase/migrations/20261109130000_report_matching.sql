-- Which project a report is about (ADR 0027: plain rules, no AI). The API suggests one, or
-- abstains; the reviewer sees the candidates and links the project when publishing.

alter table reports
  add column matched_contract_id text,
  add column match_confidence real,
  add column match_candidates jsonb not null default '[]'::jsonb;

-- The API's suggestion for a report, right after it is saved.
create function record_match(
  p_report_id bigint, p_contract_id text, p_confidence real, p_candidates jsonb
) returns void
language sql
as $$
  update reports
  set matched_contract_id = p_contract_id, match_confidence = p_confidence,
      match_candidates = p_candidates
  where id = p_report_id;
$$;

-- What the reporter sees, now with the suggested project (null when a reviewer will pick).
create or replace function track_report(p_code_hash text) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'status', r.status,
    'sent_at', r.created_at,
    'matched_contract_id', r.matched_contract_id,
    'history', coalesce(
      (select jsonb_agg(
                jsonb_build_object('status', e.status, 'reason', e.reason, 'at', e.created_at)
                order by e.created_at, e.id)
         from report_events e where e.report_id = r.id),
      '[]'::jsonb),
    'published', (
      select jsonb_build_object(
        'body', p.body, 'place_name', p.place_name, 'contract_id', p.contract_id,
        'kind', p.kind, 'photo_paths', p.photo_paths, 'published_at', p.published_at)
      from published_reports p where p.report_id = r.id)
  )
  from reports r
  where r.code_hash = p_code_hash;
$$;

-- The report as sent, now with the suggestion and the candidates behind it.
create or replace function open_report(p_actor uuid, p_report_id bigint) returns jsonb
language plpgsql
as $$
declare
  r reports;
begin
  select * into r from reports where id = p_report_id for update;
  if r.id is null then
    return null;
  end if;
  if r.status = 'received' then
    update reports set status = 'under_review' where id = p_report_id;
    insert into report_events (report_id, status) values (p_report_id, 'under_review');
    r.status := 'under_review';
  end if;
  insert into audit_log (actor, action, report_id) values (p_actor, 'open_report', p_report_id);
  return jsonb_build_object(
    'id', r.id, 'sent_at', r.created_at, 'status', r.status, 'body', r.body,
    'latitude', r.latitude, 'longitude', r.longitude, 'place_name', r.place_name,
    'contract_id', r.contract_id, 'kind', r.kind,
    'matched_contract_id', r.matched_contract_id, 'match_confidence', r.match_confidence,
    'match_candidates', r.match_candidates,
    'photos', coalesce(
      (select jsonb_agg(jsonb_build_object(
                'position', p.position, 'storage_path', p.storage_path,
                'content_type', p.content_type) order by p.position)
         from report_photos p where p.report_id = r.id),
      '[]'::jsonb));
end;
$$;

-- Publishing now records the project the reviewer linked (or none). A new six-argument version
-- alongside the old one (nothing is dropped); the API calls this one.
create function publish_report(
  p_actor uuid,
  p_report_id bigint,
  p_body text,
  p_place_name text,
  p_photo_paths text[],
  p_contract_id text
) returns boolean
language plpgsql
as $$
declare
  r reports;
begin
  select * into r from reports where id = p_report_id for update;
  if r.id is null or r.status not in ('received', 'under_review') then
    return false;
  end if;
  insert into published_reports
    (report_id, body, latitude, longitude, place_name, contract_id, kind, photo_paths)
  values
    (p_report_id, p_body, r.latitude, r.longitude, p_place_name, p_contract_id, r.kind,
     coalesce(p_photo_paths, '{}'));
  update reports set status = 'published' where id = p_report_id;
  insert into report_events (report_id, status) values (p_report_id, 'published');
  insert into audit_log (actor, action, report_id, details)
  values (p_actor, 'publish_report', p_report_id, jsonb_build_object(
    'text_edited', p_body is distinct from r.body,
    'photos_published', coalesce(array_length(p_photo_paths, 1), 0),
    'contract_id', p_contract_id,
    'suggestion_followed', p_contract_id is not distinct from r.matched_contract_id));
  return true;
end;
$$;

revoke execute on function record_match(bigint, text, real, jsonb),
  publish_report(uuid, bigint, text, text, text[], text)
  from public, anon, authenticated;
grant execute on function record_match(bigint, text, real, jsonb),
  publish_report(uuid, bigint, text, text, text[], text)
  to service_role;
