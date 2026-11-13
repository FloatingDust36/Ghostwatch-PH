-- Reports no longer carry a kind of problem (ADR 0042), step 1 of 2: the functions are rebuilt
-- without it. The old submit_report (with p_kind) stays until the API that calls it is replaced;
-- 20261114110000_drop_report_kind.sql then removes it and the columns.

create function submit_report(
  p_code_hash text,
  p_body text,
  p_latitude double precision,
  p_longitude double precision,
  p_place_name text,
  p_contract_id text,
  p_source_hash text,
  p_photos jsonb default '[]'::jsonb
) returns bigint
language plpgsql
as $$
declare
  new_id bigint;
begin
  if not report_allowed(p_source_hash) then
    return null;
  end if;
  insert into reports (code_hash, body, latitude, longitude, place_name, contract_id, source_hash)
  values (p_code_hash, p_body, p_latitude, p_longitude, p_place_name, p_contract_id, p_source_hash)
  returning id into new_id;
  insert into report_photos (report_id, position, storage_path, content_type)
  select new_id, (photo ->> 'position')::smallint, photo ->> 'storage_path', photo ->> 'content_type'
  from jsonb_array_elements(p_photos) as photo;
  insert into report_events (report_id, status) values (new_id, 'received');
  return new_id;
end;
$$;

revoke execute on function
  submit_report(text, text, double precision, double precision, text, text, text, jsonb)
  from public, anon, authenticated;
grant execute on function
  submit_report(text, text, double precision, double precision, text, text, text, jsonb)
  to service_role;

create or replace function track_report(p_code_hash text) returns jsonb
language sql
stable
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
        'photo_paths', p.photo_paths, 'published_at', p.published_at)
      from published_reports p where p.report_id = r.id)
  )
  from reports r
  where r.code_hash = p_code_hash;
$$;

create or replace function moderation_queue() returns jsonb
language sql
stable
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'sent_at', r.created_at, 'status', r.status, 'place_name', r.place_name,
      'contract_id', r.contract_id, 'excerpt', left(r.body, 160),
      'photos', (select count(*) from report_photos p where p.report_id = r.id))
    order by r.created_at, r.id), '[]'::jsonb)
  from reports r
  where r.status in ('received', 'under_review');
$$;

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
    'contract_id', r.contract_id,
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

create or replace function publish_report(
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
    (report_id, body, latitude, longitude, place_name, contract_id, photo_paths)
  values
    (p_report_id, p_body, r.latitude, r.longitude, p_place_name, p_contract_id,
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
