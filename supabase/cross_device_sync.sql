-- Cross-device account sync for registered users.
-- Run in the Supabase SQL editor (idempotent; safe to re-run).
--
-- Supabase becomes the source of truth for a registered user's closet,
-- profile/model presets, current outfit, 2D gallery, and 3D history.
-- Every table is keyed by auth user id and locked down with RLS so a user
-- can only ever read/write their own rows. Guests (no auth user) never
-- touch these tables.

-- ----- Closet items ----------------------------------------------------------
create table if not exists public.wardrobe_closet_items (
  id uuid not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  category text not null,
  image_url text not null,
  storage_bucket text,
  storage_path text,
  mime_type text,
  file_size bigint,
  temporary boolean not null default false,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists wardrobe_closet_items_user_created_idx
  on public.wardrobe_closet_items (user_id, created_at desc);

-- ----- One state row per user: profile, model preferences, current outfit ----
create table if not exists public.wardrobe_user_state (
  user_id uuid primary key references auth.users (id) on delete cascade,
  profile jsonb,
  model_preferences jsonb,
  current_outfit jsonb,
  updated_at timestamptz not null default now()
);

-- ----- Generated 2D looks (7-day expiry) -------------------------------------
create table if not exists public.wardrobe_looks_2d (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  look jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (user_id, id)
);

create index if not exists wardrobe_looks_2d_user_created_idx
  on public.wardrobe_looks_2d (user_id, created_at desc);

-- ----- 3D job history (7-day expiry) -----------------------------------------
create table if not exists public.wardrobe_jobs_3d (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  job jsonb not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  primary key (user_id, id)
);

create index if not exists wardrobe_jobs_3d_user_created_idx
  on public.wardrobe_jobs_3d (user_id, created_at desc);

-- ----- Row Level Security: own rows only -------------------------------------
alter table public.wardrobe_closet_items enable row level security;
alter table public.wardrobe_user_state enable row level security;
alter table public.wardrobe_looks_2d enable row level security;
alter table public.wardrobe_jobs_3d enable row level security;

do $$
declare
  tbl text;
begin
  foreach tbl in array array[
    'wardrobe_closet_items',
    'wardrobe_user_state',
    'wardrobe_looks_2d',
    'wardrobe_jobs_3d'
  ] loop
    execute format('drop policy if exists "Users select own rows" on public.%I', tbl);
    execute format('drop policy if exists "Users insert own rows" on public.%I', tbl);
    execute format('drop policy if exists "Users update own rows" on public.%I', tbl);
    execute format('drop policy if exists "Users delete own rows" on public.%I', tbl);

    execute format(
      'create policy "Users select own rows" on public.%I for select using (auth.uid() = user_id)', tbl);
    execute format(
      'create policy "Users insert own rows" on public.%I for insert with check (auth.uid() = user_id)', tbl);
    execute format(
      'create policy "Users update own rows" on public.%I for update using (auth.uid() = user_id) with check (auth.uid() = user_id)', tbl);
    execute format(
      'create policy "Users delete own rows" on public.%I for delete using (auth.uid() = user_id)', tbl);
  end loop;
end $$;

-- ----- Storage: clothing images ----------------------------------------------
-- Public-read bucket; writes are restricted to the user's own folder
-- ({userId}/...). storage_path stays the permanent source of truth; public
-- URLs are derived from it, never blob:/localhost URLs.
insert into storage.buckets (id, name, public)
values ('clothing', 'clothing', true)
on conflict (id) do update set public = excluded.public;

drop policy if exists "Public read clothing images" on storage.objects;
drop policy if exists "Users upload own clothing images" on storage.objects;
drop policy if exists "Users update own clothing images" on storage.objects;
drop policy if exists "Users delete own clothing images" on storage.objects;

create policy "Public read clothing images"
  on storage.objects
  for select
  using (bucket_id = 'clothing');

create policy "Users upload own clothing images"
  on storage.objects
  for insert
  with check (
    bucket_id = 'clothing'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "Users update own clothing images"
  on storage.objects
  for update
  using (
    bucket_id = 'clothing'
    and auth.uid()::text = (storage.foldername(name))[1]
  )
  with check (
    bucket_id = 'clothing'
    and auth.uid()::text = (storage.foldername(name))[1]
  );

create policy "Users delete own clothing images"
  on storage.objects
  for delete
  using (
    bucket_id = 'clothing'
    and auth.uid()::text = (storage.foldername(name))[1]
  );
