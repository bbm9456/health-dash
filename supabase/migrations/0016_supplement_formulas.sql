-- Ingredients of a supplement, copied from its label when a person confirms it (shape: Formula in src/lib/formula.ts).
-- The copy sits on each period, so history keeps what was actually taken even if the brand or the label database changes.
-- The one on the pick list is only the starting point for the next period.
alter table public.intervention_catalog
  add column formula jsonb check (jsonb_typeof(formula) = 'object');
alter table public.interventions
  add column formula jsonb check (jsonb_typeof(formula) = 'object'),
  add column units_per_day numeric check (units_per_day > 0);  -- in the formula's own unit, such as capsules

-- Same as in 0005, and the new period carries the ingredients over unless a new formula is given.
drop function public.change_dose(uuid, date, text, text, text);
create function public.change_dose(
  p_intervention uuid, p_date date, p_dose text, p_frequency text, p_reason text,
  p_units_per_day numeric default null, p_formula jsonb default null
) returns uuid language plpgsql security invoker set search_path = '' as $$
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
  insert into public.interventions (person_id, kind, name, catalog_id, dose, frequency, started_on, reason, practitioner_id, formula, units_per_day)
  values (cur.person_id, cur.kind, cur.name, cur.catalog_id, p_dose, p_frequency, p_date, p_reason, cur.practitioner_id,
    coalesce(p_formula, cur.formula), p_units_per_day)
  returning id into new_id;
  return new_id;
end; $$;
revoke all on function public.change_dose(uuid, date, text, text, text, numeric, jsonb) from public, anon;
grant execute on function public.change_dose(uuid, date, text, text, text, numeric, jsonb) to authenticated;
