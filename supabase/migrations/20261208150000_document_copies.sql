-- A published finding keeps the document it rests on (A19, ADR 0079, decision 9): when a finding
-- is accepted and published, the PDF is copied into Storage, one copy for each document, replaced
-- when a newer one is published. The public page shows the finding's page from the copy, and the
-- finding keeps its link, page, quote and the file's SHA-256 whether or not a copy was made.

insert into storage.buckets (id, name, public, file_size_limit)
values ('document-copies', 'document-copies', false, 52428800)
on conflict (id) do nothing;

create table document_copies (
  contract_id text not null references projects (contract_id) on delete cascade,
  doc_type text not null check (doc_type in
    ('contract_agreement', 'notice_of_award', 'notice_to_proceed', 'advertisement')),
  storage_path text not null,
  sha256 text not null,
  bytes integer not null,
  copied_at timestamptz not null default now(),
  primary key (contract_id, doc_type)
);
alter table document_copies enable row level security;
revoke all on document_copies from anon, authenticated;
grant select, insert, update, delete on document_copies to service_role;
grant select (contract_id, doc_type, sha256, copied_at) on document_copies to anon, authenticated;
create policy document_copies_are_public on document_copies
  for select to anon, authenticated using (true);

create function save_document_copy(
  p_contract_id text, p_doc_type text, p_path text, p_sha256 text, p_bytes integer)
returns void
language sql
as $$
  insert into document_copies (contract_id, doc_type, storage_path, sha256, bytes)
  values (p_contract_id, p_doc_type, p_path, p_sha256, p_bytes)
  on conflict (contract_id, doc_type) do update
    set storage_path = excluded.storage_path, sha256 = excluded.sha256,
        bytes = excluded.bytes, copied_at = now();
$$;

-- A copy whose finding is no longer published goes: the paths of the ones removed.
create function drop_document_copies(p_contract_id text, p_keep text[]) returns text[]
language sql
as $$
  with gone as (
    delete from document_copies
    where contract_id = p_contract_id and not (doc_type = any (p_keep))
    returning storage_path)
  select coalesce(array_agg(storage_path), '{}') from gone;
$$;

-- What Storage holds, all buckets together, for the 80% rule and the admin screen.
create function storage_used() returns bigint
language sql
security definer
set search_path = ''
as $$
  select coalesce(sum((metadata ->> 'size')::bigint), 0) from storage.objects;
$$;

revoke execute on function save_document_copy(text, text, text, text, integer),
  drop_document_copies(text, text[]), storage_used() from public, anon, authenticated;
grant execute on function save_document_copy(text, text, text, text, integer),
  drop_document_copies(text, text[]), storage_used() to service_role;
