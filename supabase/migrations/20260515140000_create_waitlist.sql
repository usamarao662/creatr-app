-- Creatr: landing page early-access waitlist (public insert via RLS, no public reads).
-- Apply with Supabase CLI (`supabase db push`) or paste into SQL Editor.

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  created_at timestamptz not null default now()
);

comment on table public.waitlist is 'Early access signups from marketing landing; email normalized to lowercase in app.';

create unique index if not exists waitlist_email_lower_unique on public.waitlist (lower(trim(email)));

alter table public.waitlist enable row level security;

drop policy if exists "waitlist_insert_anon_authenticated" on public.waitlist;
create policy "waitlist_insert_anon_authenticated"
on public.waitlist for insert
to anon, authenticated
with check (
  length(trim(email)) between 5 and 320
);

-- No SELECT policies for anon/authenticated — list stays server-side only.
-- Optional: add a service-role-only policy or use the dashboard SQL editor to query.
