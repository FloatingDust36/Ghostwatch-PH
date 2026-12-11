-- The map asks for the published projects in position order (published_entry is not null). With
-- nearly none published, Postgres read all 248,421 rows to find them and the request timed out
-- (a 500 on the live site). An index over only the published rows makes it immediate.

create index projects_published_by_position on projects (position)
  where published_entry is not null;
