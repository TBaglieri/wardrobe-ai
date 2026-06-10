-- Premium "Saved Outfits": the full composition behind a generated look
-- (closet item refs, model details, style notes, preview) saved per account.
-- Run in the Supabase SQL editor (idempotent; safe to re-run).
-- Same own-rows-only RLS pattern as supabase/cross_device_sync.sql.
--
-- Saved outfits intentionally have NO expires_at: the 7-day expiry of
-- generated 2D/3D media must never delete a saved composition.

create table if not exists public.wardrobe_saved_outfits (
  id text not null,
  user_id uuid not null references auth.users (id) on delete cascade,
  outfit jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);

create index if not exists wardrobe_saved_outfits_user_created_idx
  on public.wardrobe_saved_outfits (user_id, created_at desc);

alter table public.wardrobe_saved_outfits enable row level security;

drop policy if exists "Users select own rows" on public.wardrobe_saved_outfits;
drop policy if exists "Users insert own rows" on public.wardrobe_saved_outfits;
drop policy if exists "Users update own rows" on public.wardrobe_saved_outfits;
drop policy if exists "Users delete own rows" on public.wardrobe_saved_outfits;

create policy "Users select own rows"
  on public.wardrobe_saved_outfits for select using (auth.uid() = user_id);

create policy "Users insert own rows"
  on public.wardrobe_saved_outfits for insert with check (auth.uid() = user_id);

create policy "Users update own rows"
  on public.wardrobe_saved_outfits for update
  using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "Users delete own rows"
  on public.wardrobe_saved_outfits for delete using (auth.uid() = user_id);
