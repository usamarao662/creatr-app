-- Creatr: private bucket for video uploads + basic per-user paths.
-- Run via Supabase CLI (`supabase db push`) or paste into SQL Editor in the dashboard.

insert into storage.buckets (id, name, public)
values ('videos', 'videos', false)
on conflict (id) do nothing;

-- Policies: authenticated users read/write only objects under their user id folder.
-- Path shape: `{auth.uid()}/...` (see src/lib/storage/video-paths.ts)

drop policy if exists "videos_select_own_folder" on storage.objects;
drop policy if exists "videos_insert_own_folder" on storage.objects;
drop policy if exists "videos_update_own_folder" on storage.objects;
drop policy if exists "videos_delete_own_folder" on storage.objects;

create policy "videos_select_own_folder"
on storage.objects for select
to authenticated
using (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "videos_insert_own_folder"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "videos_update_own_folder"
on storage.objects for update
to authenticated
using (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "videos_delete_own_folder"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'videos'
  and split_part(name, '/', 1) = auth.uid()::text
);
