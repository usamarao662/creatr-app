-- Creatr: fix Storage RLS for private `videos` bucket.
-- Fixes createSignedUploadUrl: "new row violates row-level security policy" (403).
-- Use auth.jwt()->>'sub' for the first folder segment (Supabase Storage docs); it matches
-- auth.uid() for normal Supabase Auth sessions but behaves correctly in Storage RLS checks.
--
-- App object key (must match): {user_id}/{timestamp}-{safe_filename}
-- Example: 9b2c0a1e-....-....-....-.... / 1715600000000-my_clip.mp4
-- See: src/lib/storage/video-paths.ts → buildUserVideoObjectPath()
--
-- Run via `supabase db push` or paste the same SQL into Dashboard → SQL Editor.

insert into storage.buckets (id, name, public)
values ('videos', 'videos', false)
on conflict (id) do nothing;

-- Remove policies from earlier migration (same names) plus any duplicate attempts
drop policy if exists "videos_select_own_folder" on storage.objects;
drop policy if exists "videos_insert_own_folder" on storage.objects;
drop policy if exists "videos_update_own_folder" on storage.objects;
drop policy if exists "videos_delete_own_folder" on storage.objects;
drop policy if exists "videos_authenticated_select" on storage.objects;
drop policy if exists "videos_authenticated_insert" on storage.objects;
drop policy if exists "videos_authenticated_update" on storage.objects;
drop policy if exists "videos_authenticated_delete" on storage.objects;

-- First path segment = authenticated user id (JWT `sub`, same value as auth.uid() in Supabase Auth).
-- Exactly one folder level under that id, and file name starts with digits + hyphen (timestamp- prefix).

create policy "videos_select_own_folder"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'videos'
  and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^[0-9]+-'
);

create policy "videos_insert_own_folder"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'videos'
  and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^[0-9]+-'
);

create policy "videos_update_own_folder"
on storage.objects
for update
to authenticated
using (
  bucket_id = 'videos'
  and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^[0-9]+-'
)
with check (
  bucket_id = 'videos'
  and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^[0-9]+-'
);

create policy "videos_delete_own_folder"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'videos'
  and (storage.foldername(name))[1] = (select auth.jwt() ->> 'sub')
  and cardinality(storage.foldername(name)) = 1
  and storage.filename(name) ~ '^[0-9]+-'
);
