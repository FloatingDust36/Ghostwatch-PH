-- Reviewers can look back at decided reports (A12-B8 spec item 5, the demo-review round): a list
-- by status, and a report opened with its history and, once published, its published version.

-- Reports by status: 'published', 'not_published', 'closed', or 'all'. Newest first; each with
-- when it was last decided (its last history entry).
create or replace function report_list(p_status text) returns jsonb
language sql
stable
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'sent_at', r.created_at, 'status', r.status, 'place_name', r.place_name,
      'contract_id', r.contract_id, 'excerpt', left(r.body, 160),
      'photos', (select count(*) from report_photos p where p.report_id = r.id),
      'changed_at', (select max(e.created_at) from report_events e where e.report_id = r.id))
    order by r.created_at desc, r.id desc), '[]'::jsonb)
  from reports r
  where p_status = 'all' or r.status::text = p_status;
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
      '[]'::jsonb),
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
      from published_reports p where p.report_id = r.id));
end;
$$;
