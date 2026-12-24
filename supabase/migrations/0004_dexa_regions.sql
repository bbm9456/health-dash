-- DEXA scans by body region. The scan itself is an events row (event_type 'dexa'); headline
-- numbers (body fat %, lean mass, VAT, BMD...) are also measurements so they can carry targets.
-- android/gynoid/visceral overlap the trunk and legs, so regions must not be summed blindly.
-- "arms" and "legs" are left + right; their fat_pct and bone density are recomputed from the parts.
create table public.dexa_regions (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  region text not null check (region in
    ('total', 'arms', 'l_arm', 'r_arm', 'legs', 'l_leg', 'r_leg', 'trunk', 'android', 'gynoid', 'visceral')),
  fat_lb numeric,
  lean_lb numeric,
  bone_lb numeric,
  total_lb numeric,
  fat_pct numeric,          -- fat / total mass including bone
  bone_area_cm2 numeric,
  bmc_g numeric,
  bmd_g_cm2 numeric,
  volume_cm3 numeric,       -- visceral fat only
  created_at timestamptz not null default now(),
  unique (event_id, region)
);
create index on public.dexa_regions (person_id);

alter table public.dexa_regions enable row level security;
create policy "read dexa_regions" on public.dexa_regions for select to authenticated
  using (private.can_access_person(person_id));
create policy "insert dexa_regions" on public.dexa_regions for insert to authenticated
  with check (private.can_access_person(person_id, true));
create policy "update dexa_regions" on public.dexa_regions for update to authenticated
  using (private.can_access_person(person_id, true)) with check (private.can_access_person(person_id, true));
create policy "delete dexa_regions" on public.dexa_regions for delete to authenticated
  using (private.can_access_person(person_id, true));
revoke all on public.dexa_regions from anon;
grant select, insert, update, delete on public.dexa_regions to authenticated;

-- Notes can be about one body region, in general (event_id null) or on one scan.
alter table public.notes add column dexa_region text check (dexa_region in
  ('total', 'arms', 'legs', 'trunk', 'android', 'gynoid', 'visceral'));
