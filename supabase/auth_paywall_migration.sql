alter table public.clothing_items
  add column if not exists user_id uuid,
  add column if not exists user_email text;

alter table public.profile
  add column if not exists user_id uuid,
  add column if not exists email text,
  add column if not exists ethnicity text,
  add column if not exists is_premium boolean not null default false,
  add column if not exists last_generation_at timestamptz;

create table if not exists public.generation_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  user_email text not null,
  generated_at timestamptz not null default now(),
  generation_type text not null default 'try_on'
);

create unique index if not exists profile_user_id_unique_idx
  on public.profile (user_id)
  where user_id is not null;

create unique index if not exists clothing_items_user_category_unique_idx
  on public.clothing_items (user_id, category)
  where user_id is not null;

create index if not exists generation_events_user_generated_at_idx
  on public.generation_events (user_id, generated_at desc);

alter table public.clothing_items enable row level security;
alter table public.profile enable row level security;
alter table public.generation_events enable row level security;

drop policy if exists "Users read own clothing" on public.clothing_items;
drop policy if exists "Users insert own clothing" on public.clothing_items;
drop policy if exists "Users update own clothing" on public.clothing_items;
drop policy if exists "Users read own profile" on public.profile;
drop policy if exists "Users insert own profile" on public.profile;
drop policy if exists "Users update own profile" on public.profile;
drop policy if exists "Users read own generation events" on public.generation_events;
drop policy if exists "Users insert own generation events" on public.generation_events;

create policy "Users read own clothing"
  on public.clothing_items
  for select
  using (user_id is null or auth.uid() = user_id);

create policy "Users insert own clothing"
  on public.clothing_items
  for insert
  with check (auth.uid() = user_id);

create policy "Users update own clothing"
  on public.clothing_items
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users read own profile"
  on public.profile
  for select
  using (user_id is null or auth.uid() = user_id);

create policy "Users insert own profile"
  on public.profile
  for insert
  with check (auth.uid() = user_id);

create policy "Users update own profile"
  on public.profile
  for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

create policy "Users read own generation events"
  on public.generation_events
  for select
  using (auth.uid() = user_id);

create policy "Users insert own generation events"
  on public.generation_events
  for insert
  with check (auth.uid() = user_id);
