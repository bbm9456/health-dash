-- The "Needs input" page. Gaps such as an unknown stop date are found by the app (src/lib/review.ts), so they get a row here
-- only once someone answers, dismisses or postpones them. Questions and missing documents from an import are rows from the start.
create table public.review_items (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  key text not null,              -- 'stop:<id>', 'dose:<id>' or 'date:<id>' for a gap, otherwise any name unique to the person
  kind text not null check (kind in ('gap', 'question', 'document')),
  question text not null check (btrim(question) <> ''),
  context text,                   -- what the record or the source says
  important boolean not null default false,
  intervention_id uuid references public.interventions(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  status text not null default 'open' check (status in ('open', 'later', 'unknowable', 'answered')),
  answer text,
  previous jsonb,                 -- the values a correction replaced, so it can be undone
  applied jsonb,                  -- the values it put there
  snooze_until date,
  updated_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (person_id, key)
);
create index on public.review_items (intervention_id);
create index on public.review_items (event_id);
create index on public.review_items (updated_by);

create function private.touch_review_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  new.updated_by = coalesce((select auth.uid()), new.updated_by);
  return new;
end; $$;
create trigger review_items_touch before update on public.review_items
  for each row execute function private.touch_review_item();

alter table public.review_items enable row level security;
create policy "read review_items" on public.review_items for select to authenticated
  using (private.can_access_person(person_id));
create policy "insert review_items" on public.review_items for insert to authenticated
  with check (private.can_access_person(person_id, true));
create policy "update review_items" on public.review_items for update to authenticated
  using (private.can_access_person(person_id, true)) with check (private.can_access_person(person_id, true));
create policy "delete review_items" on public.review_items for delete to authenticated
  using (private.can_access_person(person_id, true));
revoke all on public.review_items from anon;
grant select, insert, update, delete on public.review_items to authenticated;

-- Correct one record and keep the answer with the values it replaced, in one step. Runs with the caller's own permissions.
create function public.answer_review(
  p_person uuid, p_key text, p_kind text, p_question text, p_answer text,
  p_intervention uuid default null, p_event uuid default null, p_change jsonb default null
) returns void language plpgsql security invoker set search_path = '' as $$
declare i public.interventions; e public.events; prev jsonb; new_date date;
begin
  if p_change is not null and p_intervention is not null then
    if exists (select 1 from jsonb_object_keys(p_change) k where k not in ('stopped_on', 'stop_date_unknown', 'dose', 'frequency')) then
      raise exception 'That can''t be corrected here.';
    end if;
    select * into i from public.interventions where id = p_intervention and person_id = p_person for update;
    if i.id is null then raise exception 'Entry not found, or you can''t edit it.'; end if;
    select jsonb_object_agg(k, to_jsonb(i) -> k) into prev from jsonb_object_keys(p_change) k;
    i := jsonb_populate_record(i, p_change);
    update public.interventions set stopped_on = i.stopped_on, stop_date_unknown = i.stop_date_unknown, dose = i.dose, frequency = i.frequency
      where id = i.id;
  elsif p_change is not null and p_event is not null then
    new_date := (p_change ->> 'occurred_on')::date;
    if new_date is null then raise exception 'Pick a date.'; end if;
    select * into e from public.events where id = p_event and person_id = p_person for update;
    if e.id is null then raise exception 'Entry not found, or you can''t edit it.'; end if;
    prev := jsonb_build_object('occurred_on', e.occurred_on, 'date_approximate', e.details -> 'date_approximate');
    update public.events set occurred_on = new_date, details = details - 'date_approximate' where id = e.id;
    update public.measurements set measured_on = new_date where event_id = e.id and measured_on = e.occurred_on;
  elsif p_change is not null then
    raise exception 'There is no entry to correct.';
  end if;
  insert into public.review_items (person_id, key, kind, question, intervention_id, event_id, status, answer, previous, applied)
  values (p_person, p_key, p_kind, p_question, p_intervention, p_event, 'answered', p_answer, prev, p_change)
  on conflict (person_id, key) do update set status = 'answered', answer = excluded.answer,
    previous = excluded.previous, applied = excluded.applied, snooze_until = null;
end; $$;

-- Reopen an item, putting back what a correction replaced unless the record has been changed again since.
create function public.undo_review(p_id uuid)
returns void language plpgsql security invoker set search_path = '' as $$
declare r public.review_items; i public.interventions; e public.events;
begin
  select * into r from public.review_items where id = p_id for update;
  if r.id is null then raise exception 'Item not found, or you can''t edit it.'; end if;
  if r.applied is not null and r.intervention_id is not null then
    select * into i from public.interventions where id = r.intervention_id for update;
    if not to_jsonb(i) @> r.applied then raise exception 'This entry has been changed since, so it can''t be undone here. Use Edit instead.'; end if;
    i := jsonb_populate_record(i, r.previous);
    update public.interventions set stopped_on = i.stopped_on, stop_date_unknown = i.stop_date_unknown, dose = i.dose, frequency = i.frequency
      where id = i.id;
  elsif r.applied is not null and r.event_id is not null then
    select * into e from public.events where id = r.event_id for update;
    if e.occurred_on <> (r.applied ->> 'occurred_on')::date then raise exception 'This entry has been changed since, so it can''t be undone here. Use Edit instead.'; end if;
    update public.events set occurred_on = (r.previous ->> 'occurred_on')::date,
      details = details || jsonb_strip_nulls(jsonb_build_object('date_approximate', r.previous -> 'date_approximate')) where id = e.id;
    update public.measurements set measured_on = (r.previous ->> 'occurred_on')::date where event_id = e.id and measured_on = e.occurred_on;
  end if;
  update public.review_items set status = 'open', answer = null, previous = null, applied = null, snooze_until = null where id = r.id;
end; $$;

revoke all on function public.answer_review(uuid, text, text, text, text, uuid, uuid, jsonb) from public, anon;
revoke all on function public.undo_review(uuid) from public, anon;
grant execute on function public.answer_review(uuid, text, text, text, text, uuid, uuid, jsonb) to authenticated;
grant execute on function public.undo_review(uuid) to authenticated;
