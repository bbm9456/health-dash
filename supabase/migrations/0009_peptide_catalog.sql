alter table public.intervention_catalog drop constraint intervention_catalog_kind_check;
alter table public.intervention_catalog add constraint intervention_catalog_kind_check
  check (kind in ('supplement', 'medication', 'peptide'));

-- Same as in 0005, with peptides matched to the pick list too.
create or replace function private.fill_catalog_id() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.catalog_id is null and new.kind in ('supplement', 'medication', 'peptide') then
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
