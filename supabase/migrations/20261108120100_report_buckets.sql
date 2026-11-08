-- The two photo buckets (Storage is shared by the whole project, so the API tests use these too,
-- under their own folder). Originals are private: only FastAPI (with the secret key) reads and
-- writes them, and staff see them through short-lived links. Published photos are public.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('report-originals', 'report-originals', false, 8388608, array['image/jpeg', 'image/png']),
  ('report-photos', 'report-photos', true, 8388608, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;
