create table if not exists public.closet_items (
  id uuid primary key default gen_random_uuid(),
  user_email text not null,
  name text not null,
  category text not null check (category in ('Top', 'Bottom', 'Shoes', 'Layer')),
  image_url text not null,
  storage_path text,
  created_at timestamptz not null default now()
);

create table if not exists public.profiles (
  email text primary key,
  gender text not null default 'Woman',
  ethnicity text not null default 'Black',
  height text not null default '66',
  weight text not null default '140',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.closet_items
  add column if not exists storage_path text;

create index if not exists closet_items_user_email_created_at_idx
  on public.closet_items (user_email, created_at desc);

alter table public.closet_items enable row level security;
alter table public.profiles enable row level security;

drop policy if exists "Prototype can read closet items" on public.closet_items;
drop policy if exists "Prototype can insert closet items" on public.closet_items;
drop policy if exists "Prototype can read profiles" on public.profiles;
drop policy if exists "Prototype can insert profiles" on public.profiles;
drop policy if exists "Prototype can update profiles" on public.profiles;
drop policy if exists "Prototype can read closet images" on storage.objects;
drop policy if exists "Prototype can insert closet images" on storage.objects;

insert into storage.buckets (id, name, public)
values ('closet-images', 'closet-images', true)
on conflict (id) do update set public = excluded.public;

-- Prototype policy: this app currently captures Gmail as profile text, not
-- Supabase Auth. Tighten these policies once Google auth is wired.
create policy "Prototype can read closet items"
  on public.closet_items
  for select
  using (true);

create policy "Prototype can insert closet items"
  on public.closet_items
  for insert
  with check (true);

create policy "Prototype can read profiles"
  on public.profiles
  for select
  using (true);

create policy "Prototype can insert profiles"
  on public.profiles
  for insert
  with check (true);

create policy "Prototype can update profiles"
  on public.profiles
  for update
  using (true)
  with check (true);

create policy "Prototype can read closet images"
  on storage.objects
  for select
  using (bucket_id = 'closet-images');

create policy "Prototype can insert closet images"
  on storage.objects
  for insert
  with check (bucket_id = 'closet-images');
