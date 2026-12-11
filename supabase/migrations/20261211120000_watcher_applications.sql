-- Applications to be a watcher (A23, ADR 0091). Anyone can apply; only the API reads or writes,
-- and an administrator decides. An application is personal data: nothing here is public.
--
-- No schema is named: the same SQL builds the test schema.

create type application_status as enum ('received', 'approved', 'declined');

create table watcher_applications (
  id bigint generated always as identity primary key,
  -- HMAC-SHA256 of the applicant's code: the code itself is never stored.
  code_hash text not null unique,
  name text not null check (char_length(name) between 2 and 100),
  email text not null check (char_length(email) <= 200),
  -- Their city or municipality, in their words.
  place text not null check (char_length(place) between 2 and 120),
  reason text not null check (char_length(reason) between 20 and 1000),
  status application_status not null default 'received',
  -- Shown to the applicant when declined.
  decline_reason text check (char_length(decline_reason) <= 300),
  -- HMAC-SHA256 of the sender's network address, for the spam limits only.
  source_hash text not null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid
);
create index watcher_applications_status_idx on watcher_applications (status, created_at);
create index watcher_applications_source_idx on watcher_applications (source_hash, created_at);

alter table watcher_applications enable row level security;
revoke all on watcher_applications from anon, authenticated;
grant select, insert, update, delete on watcher_applications to service_role;

-- Save an application. Null when over the limit: 3 a day from one network, 100 a day in all.
create function apply_to_watch(
  p_code_hash text, p_name text, p_email text, p_place text, p_reason text, p_source_hash text
) returns bigint
language plpgsql
as $$
declare
  new_id bigint;
begin
  if (select count(*) from watcher_applications
        where source_hash = p_source_hash and created_at > now() - interval '1 day') >= 3
     or (select count(*) from watcher_applications
        where created_at > now() - interval '1 day') >= 100 then
    return null;
  end if;
  insert into watcher_applications (code_hash, name, email, place, reason, source_hash)
  values (p_code_hash, p_name, p_email, p_place, p_reason, p_source_hash)
  returning id into new_id;
  return new_id;
end;
$$;

-- What the applicant sees for a code: only the status and, if declined, why.
create function track_application(p_code_hash text) returns jsonb
language sql stable
as $$
  select jsonb_build_object(
    'status', status, 'reason', decline_reason, 'sent_at', created_at, 'decided_at', decided_at)
  from watcher_applications
  where code_hash = p_code_hash;
$$;

-- Approve or decline a waiting application, in the audit log. False when it isn't waiting.
create function decide_application(p_actor uuid, p_id bigint, p_approve boolean, p_reason text)
returns boolean
language plpgsql
as $$
declare
  decided watcher_applications;
begin
  update watcher_applications
  set status = case when p_approve then 'approved'::application_status else 'declined' end,
      decline_reason = case when p_approve then null else p_reason end,
      decided_at = now(), decided_by = p_actor
  where id = p_id and status = 'received'
  returning * into decided;
  if decided.id is null then
    return false;
  end if;
  insert into audit_log (actor, action, details)
  values (p_actor, case when p_approve then 'approve_application' else 'decline_application' end,
    jsonb_build_object('application_id', decided.id, 'email', decided.email, 'name', decided.name));
  return true;
end;
$$;

revoke execute on function
  apply_to_watch(text, text, text, text, text, text), track_application(text),
  decide_application(uuid, bigint, boolean, text)
  from public, anon, authenticated;
grant execute on function
  apply_to_watch(text, text, text, text, text, text), track_application(text),
  decide_application(uuid, bigint, boolean, text)
  to service_role;
