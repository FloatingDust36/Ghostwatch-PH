-- The ledger's place reference for the API's runs (A17, ADR 0031): PSA's names and levels, and
-- each city's geographic province, uploaded by `python -m ghostwatch_pipeline.reference`.
-- Private: only the API and the pipeline (secret key) read and write it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reference', 'reference', false, 20971520, array['application/json'])
on conflict (id) do nothing;
