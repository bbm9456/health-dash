-- Supplement and medication pick list. Each item is saved once per person; every period of taking it at
-- one dose is an interventions row pointing at the item. A dose change closes one period and opens the
-- next on the same day, so earlier doses are never overwritten. Routines have no catalog_id.
create table public.intervention_catalog (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  kind public.intervention_kind not null check (kind in ('supplement', 'medication')),
  name text not null check (btrim(name) <> ''),
  brand text,
  default_dose text,
  default_frequency text,
  notes text,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (id, person_id)
);
create unique index intervention_catalog_name_key
  on public.intervention_catalog (person_id, kind, lower(name), lower(coalesce(brand, '')));

alter table public.intervention_catalog enable row level security;
create policy "read intervention_catalog" on public.intervention_catalog for select to authenticated
  using (private.can_access_person(person_id));
create policy "insert intervention_catalog" on public.intervention_catalog for insert to authenticated
  with check (private.can_access_person(person_id, true));
create policy "update intervention_catalog" on public.intervention_catalog for update to authenticated
  using (private.can_access_person(person_id, true)) with check (private.can_access_person(person_id, true));
create policy "delete intervention_catalog" on public.intervention_catalog for delete to authenticated
  using (private.can_access_person(person_id, true));
revoke all on public.intervention_catalog from anon;
grant select, insert, update, delete on public.intervention_catalog to authenticated;

alter table public.interventions
  add column catalog_id uuid,
  add column stop_date_unknown boolean not null default false,  -- stopped, but nobody remembers when
  add column stop_reason text,
  add constraint interventions_catalog_fkey foreign key (catalog_id, person_id)
    references public.intervention_catalog (id, person_id),
  add constraint interventions_stop_check check (not (stop_date_unknown and stopped_on is not null));

-- Put everything already recorded on the pick list, using the latest dose as the usual one.
insert into public.intervention_catalog (person_id, kind, name, default_dose, default_frequency)
select distinct on (person_id, kind, lower(btrim(name))) person_id, kind, btrim(name), dose, frequency
from public.interventions where kind in ('supplement', 'medication')
order by person_id, kind, lower(btrim(name)), started_on desc;
update public.interventions i set catalog_id = c.id
from public.intervention_catalog c
where c.person_id = i.person_id and c.kind = i.kind and lower(c.name) = lower(btrim(i.name));

create index on public.interventions (catalog_id, person_id);
-- An item can only be in progress once.
create unique index interventions_one_open_period on public.interventions (catalog_id)
  where stopped_on is null and not stop_date_unknown;

-- Entries saved without a pick-list item are matched to one by name, or added to the list.
create function private.fill_catalog_id() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.catalog_id is null and new.kind in ('supplement', 'medication') then
    select c.id into new.catalog_id from public.intervention_catalog c
    where c.person_id = new.person_id and c.kind = new.kind and lower(c.name) = lower(btrim(new.name))
    order by c.hidden, c.created_at limit 1;
    if new.catalog_id is null then
      insert into public.intervention_catalog (person_id, kind, name, default_dose, default_frequency)
      values (new.person_id, new.kind, btrim(new.name), new.dose, new.frequency) returning id into new.catalog_id;
    end if;
  end if;
  return new;
end; $$;
create trigger interventions_fill_catalog before insert on public.interventions
  for each row execute function private.fill_catalog_id();

-- Renaming a pick-list item renames it throughout its history.
create function private.sync_catalog_name() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.interventions set name = new.name, kind = new.kind where catalog_id = new.id;
  return null;
end; $$;
create trigger intervention_catalog_sync_name after update of name, kind on public.intervention_catalog
  for each row execute function private.sync_catalog_name();

-- Close the current period and open the next in one step. Runs with the caller's own permissions.
create function public.change_dose(p_intervention uuid, p_date date, p_dose text, p_frequency text, p_reason text)
returns uuid language plpgsql security invoker set search_path = '' as $$
declare cur public.interventions; new_id uuid;
begin
  select * into cur from public.interventions where id = p_intervention for update;
  if cur.id is null then raise exception 'Entry not found.'; end if;
  if cur.catalog_id is null then raise exception 'Only supplements and medications have doses.'; end if;
  if cur.stopped_on is not null or cur.stop_date_unknown then raise exception 'This one is already stopped.'; end if;
  if p_date <= cur.started_on then
    raise exception 'The change must be after the current dose started (%). To correct a mistake, use Edit.', cur.started_on;
  end if;
  update public.interventions set stopped_on = p_date where id = cur.id;
  insert into public.interventions (person_id, kind, name, catalog_id, dose, frequency, started_on, reason, practitioner_id)
  values (cur.person_id, cur.kind, cur.name, cur.catalog_id, p_dose, p_frequency, p_date, p_reason, cur.practitioner_id)
  returning id into new_id;
  return new_id;
end; $$;
revoke all on function public.change_dose(uuid, date, text, text, text) from public, anon;
grant execute on function public.change_dose(uuid, date, text, text, text) to authenticated;
