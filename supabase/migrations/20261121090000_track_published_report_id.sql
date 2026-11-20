-- Tracking a published report also gives its id, so "See it on the map" can show the reporter's
-- own report first among the project's (A12-B8 spec item 3). The published report is public
-- already; its id says nothing more about who sent it.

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
        'report_id', p.report_id,
        'body', p.body, 'place_name', p.place_name, 'contract_id', p.contract_id,
        'photo_paths', p.photo_paths, 'published_at', p.published_at)
      from published_reports p where p.report_id = r.id)
  )
  from reports r
  where r.code_hash = p_code_hash;
$$;
