-- Security hardening, RPC edge-case fixes, dead SQL cleanup, and missing query indexes.

-- ============================================================================
-- 1. Prevent cross-household people hijack (lock people.household_id immutable)
-- ============================================================================
create or replace function private.keep_person_household() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.household_id is distinct from old.household_id then
    raise exception 'A person cannot be moved to another household.';
  end if;
  return new;
end; $$;

drop trigger if exists people_keep_household on public.people;
create trigger people_keep_household before update on public.people
  for each row execute function private.keep_person_household();

-- ============================================================================
-- 2. Restrict household reference-data writes to admins/editors & deduplicate
--    permissive SELECT policies
-- ============================================================================
create or replace function private.can_edit_household(p_household uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_household_member(p_household, true)
    or exists (
      select 1
      from public.person_access pa
      join public.people pe on pe.id = pa.person_id
      where pe.household_id = p_household
        and pa.user_id = (select auth.uid())
        and pa.role = 'editor'
    );
$$;
revoke all on function private.can_edit_household(uuid) from public;
grant execute on function private.can_edit_household(uuid) to authenticated;

-- household_members: replace FOR ALL with explicit write policies
drop policy if exists "admins manage membership" on public.household_members;
create policy "admins insert membership" on public.household_members for insert to authenticated
  with check (private.is_household_member(household_id, true));
create policy "admins update membership" on public.household_members for update to authenticated
  using (private.is_household_member(household_id, true))
  with check (private.is_household_member(household_id, true));
create policy "admins delete membership" on public.household_members for delete to authenticated
  using (private.is_household_member(household_id, true));

-- person_access: replace FOR ALL with explicit write policies
drop policy if exists "admins manage access" on public.person_access;
create policy "admins insert access" on public.person_access for insert to authenticated
  with check (exists (select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)));
create policy "admins update access" on public.person_access for update to authenticated
  using (exists (select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)))
  with check (exists (select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)));
create policy "admins delete access" on public.person_access for delete to authenticated
  using (exists (select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)));

-- facilities: read-only viewers can no longer mutate/delete household facilities
drop policy if exists "members write facilities" on public.facilities;
create policy "editors insert facilities" on public.facilities for insert to authenticated
  with check (private.can_edit_household(household_id));
create policy "editors update facilities" on public.facilities for update to authenticated
  using (private.can_edit_household(household_id))
  with check (private.can_edit_household(household_id));
create policy "editors delete facilities" on public.facilities for delete to authenticated
  using (private.can_edit_household(household_id));

-- practitioners: read-only viewers can no longer mutate/delete household practitioners
drop policy if exists "members write practitioners" on public.practitioners;
create policy "editors insert practitioners" on public.practitioners for insert to authenticated
  with check (private.can_edit_household(household_id));
create policy "editors update practitioners" on public.practitioners for update to authenticated
  using (private.can_edit_household(household_id))
  with check (private.can_edit_household(household_id));
create policy "editors delete practitioners" on public.practitioners for delete to authenticated
  using (private.can_edit_household(household_id));

-- custom biomarkers: editors/admins only
drop policy if exists "write custom biomarkers" on public.biomarkers;
create policy "editors insert custom biomarkers" on public.biomarkers for insert to authenticated
  with check (household_id is not null and private.can_edit_household(household_id));
create policy "editors update custom biomarkers" on public.biomarkers for update to authenticated
  using (household_id is not null and private.can_edit_household(household_id))
  with check (household_id is not null and private.can_edit_household(household_id));
create policy "editors delete custom biomarkers" on public.biomarkers for delete to authenticated
  using (household_id is not null and private.can_edit_household(household_id));

-- household biomarker aliases: editors/admins only
drop policy if exists "write household aliases" on public.biomarker_aliases;
create policy "editors insert household aliases" on public.biomarker_aliases for insert to authenticated
  with check (household_id is not null and private.can_edit_household(household_id));
create policy "editors update household aliases" on public.biomarker_aliases for update to authenticated
  using (household_id is not null and private.can_edit_household(household_id))
  with check (household_id is not null and private.can_edit_household(household_id));
create policy "editors delete household aliases" on public.biomarker_aliases for delete to authenticated
  using (household_id is not null and private.can_edit_household(household_id));

-- Defense in depth: revoke anon privileges consistently across core tables
revoke all on
  public.households, public.household_members, public.people, public.person_access,
  public.facilities, public.practitioners, public.biomarkers, public.biomarker_aliases,
  public.unit_conversions, public.documents, public.events, public.measurements,
  public.targets, public.notes, public.interventions, public.genetic_variants
from anon;

-- ============================================================================
-- 3. Safe UUID folder cast for storage.objects policies
-- ============================================================================
create or replace function private.try_uuid(p_text text)
returns uuid language sql immutable set search_path = '' as $$
  select case
    when p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_text::uuid
    else null
  end;
$$;
revoke all on function private.try_uuid(text) from public;
grant execute on function private.try_uuid(text) to authenticated;

drop policy if exists "read person documents" on storage.objects;
create policy "read person documents" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and private.can_access_person(private.try_uuid((storage.foldername(name))[1])));

drop policy if exists "upload person documents" on storage.objects;
create policy "upload person documents" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and private.can_access_person(private.try_uuid((storage.foldername(name))[1]), true));

drop policy if exists "delete person documents" on storage.objects;
create policy "delete person documents" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and private.can_access_person(private.try_uuid((storage.foldername(name))[1]), true));

-- ============================================================================
-- 4. Enforce composite (plan_id, person_id) FK on workouts & fix save_workout
-- ============================================================================
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.workout_plans'::regclass and conname = 'workout_plans_id_person_key'
  ) then
    alter table public.workout_plans add constraint workout_plans_id_person_key unique (id, person_id);
  end if;
end $$;

alter table public.workouts drop constraint if exists workouts_plan_id_fkey;
alter table public.workouts drop constraint if exists workouts_plan_person_fkey;
alter table public.workouts
  add constraint workouts_plan_person_fkey
  foreign key (plan_id, person_id) references public.workout_plans (id, person_id)
  on delete set null (plan_id);

create or replace function public.save_workout(p_workout jsonb, p_sets jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare w public.workouts := jsonb_populate_record(null::public.workouts, p_workout);
begin
  insert into public.workouts (id, person_id, plan_id, name, performed_on, started_at, finished_at)
  values (w.id, w.person_id, w.plan_id, w.name, w.performed_on, w.started_at, w.finished_at)
  on conflict (id) do update set
    plan_id = excluded.plan_id,
    name = excluded.name,
    performed_on = excluded.performed_on,
    started_at = excluded.started_at,
    finished_at = excluded.finished_at;
  delete from public.workout_sets where workout_id = w.id;
  insert into public.workout_sets
    (workout_id, person_id, exercise_id, exercise_no, set_no, part_no, weight_lb, reps, completed_at)
  select w.id, w.person_id, s.exercise_id, s.exercise_no, s.set_no, s.part_no, s.weight_lb, s.reps, s.completed_at
  from jsonb_to_recordset(p_sets) as s(exercise_id uuid, exercise_no smallint, set_no smallint, part_no smallint,
    weight_lb numeric, reps smallint, completed_at timestamptz);
end; $$;

-- ============================================================================
-- 5. Tighten ai_reader scoping (practitioners, facilities, ai_people, ai_log)
-- ============================================================================
drop policy if exists "ai reads practitioners" on public.practitioners;
create policy "ai reads practitioners" on public.practitioners for select to ai_reader
  using (
    household_id = (select c.household_id from private.ai_client() c)
    and (
      exists (select 1 from public.events e where e.practitioner_id = id)
      or exists (select 1 from public.interventions i where i.practitioner_id = id)
    )
  );

drop policy if exists "ai reads facilities" on public.facilities;
create policy "ai reads facilities" on public.facilities for select to ai_reader
  using (
    household_id = (select c.household_id from private.ai_client() c)
    and exists (select 1 from public.events e where e.facility_id = id)
  );

create or replace function private.ai_people() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id', pe.id, 'sex', pe.sex, 'age', extract(year from age(pe.birth_date))::int,
    'items_withheld', case when c.allow_sensitive then 0 else (
      select count(*) from public.sensitive_items s where s.person_id = pe.id and case s.kind
        when 'biomarker' then private.ai_marker_category(s.item_id) = any (c.categories)
          and (exists (select 1 from public.measurements m where m.person_id = pe.id and m.biomarker_id = s.item_id)
            or exists (select 1 from public.wearable_daily w where w.person_id = pe.id and w.biomarker_id = s.item_id))
        when 'event' then exists (select 1 from public.events e where e.id = s.item_id and e.person_id = pe.id and private.ai_event_category(e.event_type) = any (c.categories))
        when 'genetic_variant' then 'genetics' = any (c.categories) and exists (select 1 from public.genetic_variants g where g.id = s.item_id and g.person_id = pe.id)
        when 'note' then 'notes' = any (c.categories) and exists (select 1 from public.notes n where n.id = s.item_id and n.person_id = pe.id)
        when 'supplement' then 'supplements' = any (c.categories) and exists (select 1 from public.intervention_catalog i where i.id = s.item_id and i.person_id = pe.id)
        else 'supplements' = any (c.categories) and exists (select 1 from public.interventions i where i.id = s.item_id and i.person_id = pe.id)
      end) end
  ) order by pe.created_at), '[]')
  from private.ai_client() c join public.people pe on pe.id = any (c.person_ids) and pe.household_id = c.household_id;
$$;

create or replace function private.ai_log(p_tool text, p_person uuid, p_request jsonb, p_rows int, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c_id uuid; c_household uuid;
begin
  select id, household_id into c_id, c_household from private.ai_client();
  if c_id is null then raise exception 'invalid key'; end if;
  insert into public.ai_access_log (client_id, person_id, tool, request, row_count, ok)
  values (
    c_id,
    (select id from public.people where id = p_person and household_id = c_household),
    left(p_tool, 100),
    case when length(p_request::text) > 2000 then '{"too_long": true}'::jsonb else p_request end,
    p_rows,
    p_ok
  );
  update public.ai_clients set last_used_at = now() where id = c_id;
end; $$;

-- ============================================================================
-- 6. Fix RPC edge cases (change_dose, answer_review/undo_review, fill_catalog_id)
-- ============================================================================
create or replace function public.change_dose(
  p_intervention uuid, p_date date, p_dose text, p_frequency text, p_reason text,
  p_units_per_day numeric default null, p_formula jsonb default null
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare cur public.interventions; new_id uuid;
begin
  select * into cur from public.interventions where id = p_intervention for update;
  if cur.id is null then raise exception 'Entry not found.'; end if;
  if cur.catalog_id is null then raise exception 'Only supplements, medications and peptides have doses.'; end if;
  if cur.stopped_on is not null or cur.stop_date_unknown then raise exception 'This one is already stopped.'; end if;
  if p_date <= cur.started_on then
    raise exception 'The change must be after the current dose started (%). To correct a mistake, use Edit.', cur.started_on;
  end if;
  update public.interventions set stopped_on = p_date where id = cur.id;
  insert into public.interventions (person_id, kind, name, catalog_id, dose, frequency, started_on, reason, practitioner_id, formula, units_per_day)
  values (cur.person_id, cur.kind, cur.name, cur.catalog_id, p_dose, p_frequency, p_date, p_reason, cur.practitioner_id,
    coalesce(p_formula, cur.formula), coalesce(p_units_per_day, cur.units_per_day))
  returning id into new_id;
  return new_id;
end; $$;

create or replace function public.answer_review(
  p_person uuid, p_key text, p_kind text, p_question text, p_answer text,
  p_intervention uuid default null, p_event uuid default null, p_change jsonb default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare i public.interventions; e public.events; prev jsonb; new_date date; effective_change jsonb;
begin
  -- Treat an empty JSON object '{}' the same as NULL so undo_review never receives a NULL previous snapshot.
  effective_change := case when p_change is not null and p_change <> '{}'::jsonb then p_change else null end;
  if effective_change is not null and p_intervention is not null then
    if exists (select 1 from jsonb_object_keys(effective_change) k where k not in ('stopped_on', 'stop_date_unknown', 'dose', 'frequency')) then
      raise exception 'That can''t be corrected here.';
    end if;
    select * into i from public.interventions where id = p_intervention and person_id = p_person for update;
    if i.id is null then raise exception 'Entry not found, or you can''t edit it.'; end if;
    select jsonb_object_agg(k, to_jsonb(i) -> k) into prev from jsonb_object_keys(effective_change) k;
    i := jsonb_populate_record(i, effective_change);
    update public.interventions set stopped_on = i.stopped_on, stop_date_unknown = i.stop_date_unknown, dose = i.dose, frequency = i.frequency
      where id = i.id;
  elsif effective_change is not null and p_event is not null then
    new_date := (effective_change ->> 'occurred_on')::date;
    if new_date is null then raise exception 'Pick a date.'; end if;
    select * into e from public.events where id = p_event and person_id = p_person for update;
    if e.id is null then raise exception 'Entry not found, or you can''t edit it.'; end if;
    prev := jsonb_build_object('occurred_on', e.occurred_on, 'date_approximate', e.details -> 'date_approximate');
    update public.events set occurred_on = new_date, details = details - 'date_approximate' where id = e.id;
    update public.measurements set measured_on = new_date where event_id = e.id and measured_on = e.occurred_on;
  elsif effective_change is not null then
    raise exception 'There is no entry to correct.';
  end if;
  insert into public.review_items (person_id, key, kind, question, intervention_id, event_id, status, answer, previous, applied)
  values (p_person, p_key, p_kind, p_question, p_intervention, p_event, 'answered', p_answer, prev, effective_change)
  on conflict (person_id, key) do update set status = 'answered', answer = excluded.answer,
    previous = excluded.previous, applied = excluded.applied, snooze_until = null;
end; $$;

create or replace function public.undo_review(p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare r public.review_items; i public.interventions; e public.events;
begin
  select * into r from public.review_items where id = p_id for update;
  if r.id is null then raise exception 'Item not found, or you can''t edit it.'; end if;
  if r.applied is not null and r.applied <> '{}'::jsonb and r.previous is not null and r.intervention_id is not null then
    select * into i from public.interventions where id = r.intervention_id for update;
    if not to_jsonb(i) @> r.applied then raise exception 'This entry has been changed since, so it can''t be undone here. Use Edit instead.'; end if;
    i := jsonb_populate_record(i, r.previous);
    update public.interventions set stopped_on = i.stopped_on, stop_date_unknown = i.stop_date_unknown, dose = i.dose, frequency = i.frequency
      where id = i.id;
  elsif r.applied is not null and r.applied <> '{}'::jsonb and r.previous is not null and r.event_id is not null then
    select * into e from public.events where id = r.event_id for update;
    if e.occurred_on <> (r.applied ->> 'occurred_on')::date then raise exception 'This entry has been changed since, so it can''t be undone here. Use Edit instead.'; end if;
    update public.events set occurred_on = (r.previous ->> 'occurred_on')::date,
      details = details || jsonb_strip_nulls(jsonb_build_object('date_approximate', r.previous -> 'date_approximate')) where id = e.id;
    update public.measurements set measured_on = (r.previous ->> 'occurred_on')::date where event_id = e.id and measured_on = e.occurred_on;
  end if;
  update public.review_items set status = 'open', answer = null, previous = null, applied = null, snooze_until = null where id = r.id;
end; $$;

create or replace function private.fill_catalog_id() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.catalog_id is null and new.kind in ('supplement', 'medication', 'peptide') then
    select c.id into new.catalog_id from public.intervention_catalog c
    where c.person_id = new.person_id and c.kind = new.kind and lower(c.name) = lower(btrim(new.name))
    order by c.hidden, c.created_at limit 1;
    if new.catalog_id is null then
      begin
        insert into public.intervention_catalog (person_id, kind, name, default_dose, default_frequency)
        values (new.person_id, new.kind, btrim(new.name), new.dose, new.frequency)
        returning id into new.catalog_id;
      exception when unique_violation then
        select c.id into new.catalog_id from public.intervention_catalog c
        where c.person_id = new.person_id and c.kind = new.kind and lower(c.name) = lower(btrim(new.name))
        order by c.hidden, c.created_at limit 1;
      end;
    end if;
  end if;
  return new;
end; $$;

-- ============================================================================
-- 7. Remove dead Oura refresh-lock artifacts (superseded by SELECT FOR UPDATE)
-- ============================================================================
drop function if exists private.acquire_oura_refresh_lock(uuid, int);
alter table private.oura_tokens drop column if exists refresh_locked_until;

-- ============================================================================
-- 8. Missing indexes for hot queries & foreign keys
-- ============================================================================
create index if not exists measurements_person_date_id_idx
  on public.measurements (person_id, measured_on, id);

create index if not exists intervention_catalog_label_id_idx
  on public.intervention_catalog ((formula->>'label_id'))
  where formula is not null;

create index if not exists wearable_daily_person_biomarker_idx
  on public.wearable_daily (person_id, biomarker_id, day desc);

create index if not exists households_created_by_idx
  on public.households (created_by);

create index if not exists documents_uploaded_by_idx
  on public.documents (uploaded_by);

create index if not exists notes_created_by_idx
  on public.notes (created_by);

create index if not exists oura_events_processing_idx
  on private.oura_events (status, received_at)
  where status in ('pending', 'failed', 'processing');
