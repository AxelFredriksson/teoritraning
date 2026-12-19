-- Grading limits move into settings so an admin can change them in the app.
-- The grade function falls back to the defaults in _shared/limits.ts if a row is missing or invalid.
insert into settings (key, value) values
  ('limit_per_hour', '60'),
  ('limit_per_day', '300'),
  ('limit_images_per_day', '80')
on conflict (key) do nothing;
