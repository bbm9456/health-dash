-- Lets an AI key read daily wearable values, as its own area ('wearables') that each key has to be given.
-- Existing keys do not gain it here. Raw Oura records, connection details and tokens stay closed to ai_reader.
alter table public.ai_clients drop constraint ai_clients_categories_check;
alter table public.ai_clients add constraint ai_clients_categories_check check (categories <@ array
  ['labs', 'body_scans', 'supplements', 'events', 'genetics', 'notes', 'wearables']::text[]);

grant select (person_id, day, biomarker_id, metric_slug, source, value, value_text, unit) on public.wearable_daily to ai_reader;
create policy "ai reads wearable_daily" on public.wearable_daily for select to ai_reader
  using (private.ai_can_read(person_id, 'wearables') and not private.ai_hidden(person_id, 'biomarker', biomarker_id));

-- As in 0006, but a marker that only has wearable readings also counts as left out when it is marked sensitive.
create or replace function private.ai_people() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id', pe.id, 'sex', pe.sex, 'age', extract(year from age(pe.birth_date))::int,
    'items_withheld', case when c.allow_sensitive then 0 else (
      select count(*) from public.sensitive_items s where s.person_id = pe.id and case s.kind
        when 'biomarker' then private.ai_marker_category(s.item_id) = any (c.categories)
          and (exists (select 1 from public.measurements m where m.person_id = pe.id and m.biomarker_id = s.item_id)
            or exists (select 1 from public.wearable_daily w where w.person_id = pe.id and w.biomarker_id = s.item_id))
        when 'event' then exists (select 1 from public.events e where e.id = s.item_id and private.ai_event_category(e.event_type) = any (c.categories))
        when 'genetic_variant' then 'genetics' = any (c.categories) and exists (select 1 from public.genetic_variants g where g.id = s.item_id)
        when 'note' then 'notes' = any (c.categories) and exists (select 1 from public.notes n where n.id = s.item_id)
        when 'supplement' then 'supplements' = any (c.categories) and exists (select 1 from public.intervention_catalog i where i.id = s.item_id)
        else 'supplements' = any (c.categories) and exists (select 1 from public.interventions i where i.id = s.item_id)
      end) end
  ) order by pe.created_at), '[]')
  from private.ai_client() c join public.people pe on pe.id = any (c.person_ids) and pe.household_id = c.household_id;
$$;
