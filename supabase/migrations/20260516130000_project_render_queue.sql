-- Background render queue fields on projects (polled by client; no websockets).

alter table public.projects
  add column if not exists render_status text not null default 'idle',
  add column if not exists render_progress smallint not null default 0,
  add column if not exists render_error text,
  add column if not exists render_output_path text,
  add column if not exists render_detail text;

comment on column public.projects.render_status is 'idle | queued | preparing | converting | captioning | uploading | rendering | completed | failed';
comment on column public.projects.render_progress is '0–100 progress for dashboard/preview polling';
comment on column public.projects.render_output_path is 'Object path in rendered-videos bucket when completed';
comment on column public.projects.render_detail is 'Optional human-readable sub-status';

alter table public.projects
  drop constraint if exists projects_render_status_check;

alter table public.projects
  add constraint projects_render_status_check
  check (
    render_status in (
      'idle',
      'queued',
      'preparing',
      'converting',
      'captioning',
      'uploading',
      'rendering',
      'completed',
      'failed'
    )
  );

alter table public.projects
  drop constraint if exists projects_render_progress_check;

alter table public.projects
  add constraint projects_render_progress_check
  check (render_progress >= 0 and render_progress <= 100);
