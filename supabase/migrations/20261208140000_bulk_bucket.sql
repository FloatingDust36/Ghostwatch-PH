-- The data the map's files are built from, so nothing depends on one computer's `data/` folder
-- (A19, ADR 0079): the ledger as zstd parquet, the official places, and the raw DPWH file, each
-- in parts under Storage's 50 MB a file. Private: only the pipeline (secret key) reads and writes
-- it, with `python -m ghostwatch_pipeline.bulk`.
insert into storage.buckets (id, name, public, file_size_limit)
values ('bulk', 'bulk', false, 52428800)
on conflict (id) do nothing;
