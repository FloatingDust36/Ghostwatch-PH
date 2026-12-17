-- An index for each foreign key that had none, so deleting or changing an account, import or
-- fetch doesn't scan the table that points at it.
--
-- No schema is named: the same SQL builds the test schema.

create index if not exists fetches_started_by_idx on fetches (started_by);
create index if not exists flag_reviews_reviewed_by_idx on flag_reviews (reviewed_by);
create index if not exists imports_uploaded_by_idx on imports (uploaded_by);
create index if not exists project_work_added_by_idx on project_work (added_by);
create index if not exists project_work_import_id_idx on project_work (import_id);
create index if not exists runs_requested_by_idx on runs (requested_by);
create index if not exists uploaded_documents_uploaded_by_idx on uploaded_documents (uploaded_by);
