-- Staff work: the moderation queue, opening a report, publishing or not, staff management, and
-- the audit log. Spec: docs/specs/A12-B8-reports.md (4, 5, 7, 9). As before: one function per
-- action, so the change and its audit entry are one transaction; only service_role may call them
-- (the API checks who the staff member is and what their role allows); no schema named, so the
-- same SQL builds the test schema.

-- A staff member's role, or null for anyone who isn't active staff.
create function staff_member(p_user_id uuid) returns jsonb
language sql stable
as $$
  select jsonb_build_object('user_id', user_id, 'email', email, 'role', role)
  from staff where user_id = p_user_id and active;
$$;

-- Any staff action worth keeping that isn't part of another function (signing in, for instance).
create function record_action(p_actor uuid, p_action text, p_details jsonb default '{}')
returns void
language sql
as $$
  insert into audit_log (actor, action, details) values (p_actor, p_action, p_details);
$$;

-- Reports waiting for a decision, oldest first: enough to choose one, not the whole text.
create function moderation_queue() returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'sent_at', r.created_at, 'status', r.status, 'place_name', r.place_name,
      'contract_id', r.contract_id, 'kind', r.kind, 'excerpt', left(r.body, 160),
      'photos', (select count(*) from report_photos p where p.report_id = r.id))
    order by r.created_at, r.id), '[]'::jsonb)
  from reports r
  where r.status in ('received', 'under_review');
$$;

-- A report as sent, for a staff member to moderate. Opening a received report puts it under
-- review (the reporter sees that); every opening is audited.
create function open_report(p_actor uuid, p_report_id bigint) returns jsonb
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
    'photos', coalesce(
      (select jsonb_agg(jsonb_build_object(
                'position', p.position, 'storage_path', p.storage_path,
                'content_type', p.content_type) order by p.position)
         from report_photos p where p.report_id = r.id),
      '[]'::jsonb));
end;
$$;

-- Publish the moderated copy: the edited text and the chosen photos (already copied to the public
-- bucket by the API). False if the report isn't waiting for a decision.
create function publish_report(
  p_actor uuid,
  p_report_id bigint,
  p_body text,
  p_place_name text,
  p_photo_paths text[]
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
    (p_report_id, p_body, r.latitude, r.longitude, p_place_name, r.contract_id,
     r.kind, coalesce(p_photo_paths, '{}'));
  update reports set status = 'published' where id = p_report_id;
  insert into report_events (report_id, status) values (p_report_id, 'published');
  insert into audit_log (actor, action, report_id, details)
  values (p_actor, 'publish_report', p_report_id, jsonb_build_object(
    'text_edited', p_body is distinct from r.body,
    'photos_published', coalesce(array_length(p_photo_paths, 1), 0)));
  return true;
end;
$$;

-- Don't publish, with the reason the reporter will see. False if it isn't waiting for a decision.
create function reject_report(p_actor uuid, p_report_id bigint, p_reason text) returns boolean
language plpgsql
as $$
declare
  r reports;
begin
  select * into r from reports where id = p_report_id for update;
  if r.id is null or r.status not in ('received', 'under_review') then
    return false;
  end if;
  update reports set status = 'not_published' where id = p_report_id;
  insert into report_events (report_id, status, reason) values (p_report_id, 'not_published', p_reason);
  insert into audit_log (actor, action, report_id, details)
  values (p_actor, 'reject_report', p_report_id, jsonb_build_object('reason', p_reason));
  return true;
end;
$$;

-- Staff management (administrators only; the API checks the role).
create function list_staff() returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', user_id, 'email', email, 'role', role, 'active', active, 'since', created_at)
    order by active desc, email), '[]'::jsonb)
  from staff;
$$;

create function set_staff(p_actor uuid, p_user_id uuid, p_email text, p_role staff_role, p_active boolean)
returns void
language plpgsql
as $$
begin
  insert into staff (user_id, email, role, active)
  values (p_user_id, p_email, p_role, p_active)
  on conflict (user_id) do update set email = excluded.email, role = excluded.role, active = excluded.active;
  insert into audit_log (actor, action, details)
  values (p_actor, 'set_staff', jsonb_build_object(
    'user_id', p_user_id, 'email', p_email, 'role', p_role, 'active', p_active));
end;
$$;

-- The audit log, newest first, a page at a time (p_before: the last id of the previous page).
create function audit_page(p_before bigint default null, p_limit int default 50) returns jsonb
language sql stable
as $$
  select coalesce(jsonb_agg(entry order by id desc), '[]'::jsonb)
  from (
    select a.id, jsonb_build_object(
      'id', a.id, 'at', a.created_at, 'action', a.action, 'report_id', a.report_id,
      'details', a.details, 'actor', a.actor,
      'actor_email', (select s.email from staff s where s.user_id = a.actor)) as entry
    from audit_log a
    where p_before is null or a.id < p_before
    order by a.id desc
    limit least(greatest(p_limit, 1), 200)
  ) page;
$$;

revoke execute on function
  staff_member(uuid), record_action(uuid, text, jsonb), moderation_queue(), open_report(uuid, bigint),
  publish_report(uuid, bigint, text, text, text[]), reject_report(uuid, bigint, text), list_staff(),
  set_staff(uuid, uuid, text, staff_role, boolean), audit_page(bigint, int)
  from public, anon, authenticated;
grant execute on function
  staff_member(uuid), record_action(uuid, text, jsonb), moderation_queue(), open_report(uuid, bigint),
  publish_report(uuid, bigint, text, text, text[]), reject_report(uuid, bigint, text), list_staff(),
  set_staff(uuid, uuid, text, staff_role, boolean), audit_page(bigint, int)
  to service_role;
