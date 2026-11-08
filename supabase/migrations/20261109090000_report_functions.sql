-- The API reaches the database over HTTPS (Supabase's API, with the secret key: the service_role),
-- because the developer's network drops direct database connections. Each action that touches
-- several tables is one function here, so it runs as one transaction: all of it or none.
--
-- Only service_role may call these functions or touch the private tables; the public still reads
-- published_reports only. As in the first migration, no schema is named: the same SQL builds the
-- test schema. The functions resolve tables through the caller's search_path, which Supabase's
-- API sets to the schema asked for (public, or test for the API's tests).

grant select, insert, update, delete
  on reports, report_photos, report_events, published_reports, staff, audit_log
  to service_role;

-- Whether a network may send another report: at most 5 an hour and 20 a day.
create function report_allowed(p_source_hash text) returns boolean
language sql stable
as $$
  select
    (select count(*) from reports
      where source_hash = p_source_hash and created_at > now() - interval '1 hour') < 5
    and
    (select count(*) from reports
      where source_hash = p_source_hash and created_at > now() - interval '1 day') < 20;
$$;

-- Save a report as sent, its photos (already in the private bucket), and its first history entry.
-- Returns null when the network is over its limit (checked again here, inside the transaction).
-- p_photos: [{"position": 1, "storage_path": "...", "content_type": "image/jpeg"}, ...]
create function submit_report(
  p_code_hash text,
  p_body text,
  p_latitude double precision,
  p_longitude double precision,
  p_place_name text,
  p_contract_id text,
  p_kind report_kind,
  p_source_hash text,
  p_photos jsonb default '[]'
) returns bigint
language plpgsql
as $$
declare
  new_id bigint;
begin
  if not report_allowed(p_source_hash) then
    return null;
  end if;
  insert into reports (code_hash, body, latitude, longitude, place_name, contract_id, kind, source_hash)
  values (p_code_hash, p_body, p_latitude, p_longitude, p_place_name, p_contract_id, p_kind, p_source_hash)
  returning id into new_id;
  insert into report_photos (report_id, position, storage_path, content_type)
  select new_id, (photo ->> 'position')::smallint, photo ->> 'storage_path', photo ->> 'content_type'
  from jsonb_array_elements(p_photos) as photo;
  insert into report_events (report_id, status) values (new_id, 'received');
  return new_id;
end;
$$;

-- What the reporter sees for a tracking code: the status, its history (with any reason given),
-- and the published version once there is one. Null for an unknown code. Never the report's id,
-- its original text, or anything about who sent it.
create function track_report(p_code_hash text) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'status', r.status,
    'sent_at', r.created_at,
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

revoke execute on function report_allowed(text), track_report(text),
  submit_report(text, text, double precision, double precision, text, text, report_kind, text, jsonb)
  from public, anon, authenticated;
grant execute on function report_allowed(text), track_report(text),
  submit_report(text, text, double precision, double precision, text, text, report_kind, text, jsonb)
  to service_role;
