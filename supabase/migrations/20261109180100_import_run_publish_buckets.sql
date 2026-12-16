-- Private buckets for importing: files imported from DPWH's API, kept exactly as received, and PDFs
-- an
-- admin uploaded for document links on bot-protected hosts. Only the API and the worker (secret
-- key) read and write them.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('imports', 'imports', false, 1048576, array['application/json']),
  ('uploaded-documents', 'uploaded-documents', false, 31457280, array['application/pdf'])
on conflict (id) do nothing;
