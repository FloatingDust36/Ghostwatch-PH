-- What reading each contract document found (A14, docs/specs/A14-document-intelligence.md): the
-- document's own facts, each with the passage it was read from, and the disagreements with the
-- record. Public documents, public findings: everyone can read them; only the pipeline (the
-- service role) writes. One row per project and document type, replaced when read again.

create table document_findings (
  contract_id text not null check (contract_id ~ '^[A-Za-z0-9-]{1,40}$'),
  doc_type text not null check (doc_type in
    ('contract_agreement', 'notice_of_award', 'notice_to_proceed', 'advertisement')),
  url text not null,
  retrieved_at timestamptz,
  sha256 text,
  -- read: facts extracted; unreadable: no usable text; abstained: no provider could read it today
  status text not null check (status in ('read', 'unreadable', 'abstained')),
  text_source text check (text_source in ('text', 'ocr')),
  reader text, -- provider/model that read it
  facts jsonb not null default '{}'::jsonb,
  red_flags jsonb not null default '[]'::jsonb,
  checked_at timestamptz not null default now(),
  primary key (contract_id, doc_type)
);
create index document_findings_checked_idx on document_findings (checked_at desc);

alter table document_findings enable row level security;
revoke all on document_findings from anon, authenticated;
grant select on document_findings to anon, authenticated;
grant select, insert, update, delete on document_findings to service_role;
create policy document_findings_readable_by_everyone on document_findings
  for select to anon, authenticated
  using (true);
