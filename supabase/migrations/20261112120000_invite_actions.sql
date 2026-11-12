-- Invites by email (ADR 0037): sending an invite again, and cancelling one (its unused account is
-- deleted by the API through Supabase Auth; here its staff row goes), each in the audit log.

create function note_invite_sent_again(p_actor uuid, p_user_id uuid, p_email text) returns void
language sql
as $$
  insert into audit_log (actor, action, details)
  values (p_actor, 'resend_invite', jsonb_build_object('user_id', p_user_id, 'email', p_email));
$$;

create function cancel_invite(p_actor uuid, p_user_id uuid) returns boolean
language plpgsql
as $$
declare
  removed staff;
begin
  delete from staff where user_id = p_user_id returning * into removed;
  if removed.user_id is null then
    return false;
  end if;
  insert into audit_log (actor, action, details)
  values (p_actor, 'cancel_invite', jsonb_build_object(
    'user_id', p_user_id, 'email', removed.email, 'role', removed.role));
  return true;
end;
$$;

revoke execute on function note_invite_sent_again(uuid, uuid, text), cancel_invite(uuid, uuid)
  from public, anon, authenticated;
grant execute on function note_invite_sent_again(uuid, uuid, text), cancel_invite(uuid, uuid)
  to service_role;
