-- Groups of related biomarkers a person has saved to see on one page. The ready-made groups live in src/lib/markerGroups.ts.
create table public.marker_groups (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  biomarker_ids uuid[] not null check (cardinality(biomarker_ids) >= 2), -- in display order
  created_at timestamptz not null default now()
);
create unique index marker_groups_name_key on public.marker_groups (person_id, lower(btrim(name)));

alter table public.marker_groups enable row level security;
create policy "read marker_groups" on public.marker_groups for select to authenticated
  using (private.can_access_person(person_id));
create policy "insert marker_groups" on public.marker_groups for insert to authenticated
  with check (private.can_access_person(person_id, true));
create policy "update marker_groups" on public.marker_groups for update to authenticated
  using (private.can_access_person(person_id, true)) with check (private.can_access_person(person_id, true));
create policy "delete marker_groups" on public.marker_groups for delete to authenticated
  using (private.can_access_person(person_id, true));
revoke all on public.marker_groups from anon;
grant select, insert, update, delete on public.marker_groups to authenticated;
