-- Saved AI model presets ("My AI Models") for registered users.
-- Run in the Supabase SQL editor (idempotent; safe to re-run).
-- Same own-rows-only RLS pattern as supabase/cross_device_sync.sql.

create table if not exists public.wardrobe_ai_models (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  model jsonb not null,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists wardrobe_ai_models_user_created_idx
  on public.wardrobe_ai_models (user_id, created_at desc);

alter table public.wardrobe_ai_models enable row level security;

drop policy if exists "Users select own rows" on public.wardrobe_ai_models;
drop policy if exists "Users insert own rows" on public.wardrobe_ai_models;
drop policy if exists "Users update own rows" on public.wardrobe_ai_models;
drop policy if exists "Users delete own rows" on public.wardrobe_ai_models;

create policy "Users select own rows"
  on public.wardrobe_ai_models for select using (auth.uid() = user_id);

create policy "Users insert own rows"
  on public.wardrobe_ai_models for insert with check (auth.uid() = user_id);

create policy "Users update own rows"
  on public.wardrobe_ai_models for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users delete own rows"
  on public.wardrobe_ai_models for delete using (auth.uid() = user_id);
