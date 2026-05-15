-- Creatr: outputs from server-side timeline render (FFmpeg).
-- Same path convention as uploads: `{auth.uid()}/...`

insert into storage.buckets (id, name, public)
values ('rendered-videos', 'rendered-videos', false)
on conflict (id) do nothing;

drop policy if exists "rendered_videos_select_own_folder" on storage.objects;
drop policy if exists "rendered_videos_insert_own_folder" on storage.objects;
drop policy if exists "rendered_videos_update_own_folder" on storage.objects;
drop policy if exists "rendered_videos_delete_own_folder" on storage.objects;

create policy "rendered_videos_select_own_folder"
on storage.objects for select
to authenticated
using (
  bucket_id = 'rendered-videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "rendered_videos_insert_own_folder"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'rendered-videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "rendered_videos_update_own_folder"
on storage.objects for update
to authenticated
using (
  bucket_id = 'rendered-videos'
  and split_part(name, '/', 1) = auth.uid()::text
);

create policy "rendered_videos_delete_own_folder"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'rendered-videos'
  and split_part(name, '/', 1) = auth.uid()::text
);
