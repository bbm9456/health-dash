-- Read-only access for AI tools. Each tool has its own key (ai_clients). The MCP server connects as the ai_reader
-- login, which can only select, and passes the hash of the caller's key; the policies below look that key up
-- themselves, so what a key may see is decided here and not in the server's code.

-- ---------- keys ----------
create table public.ai_clients (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'), -- sha-256; the key itself is never stored
  key_hint text not null,                                            -- last characters, to tell keys apart
  person_ids uuid[] not null default '{}',
  categories text[] not null default '{}' check (categories <@ array
    ['labs', 'body_scans', 'supplements', 'events', 'genetics', 'notes']::text[]),
  allow_sensitive boolean not null default false,
  expires_at timestamptz not null default now() + interval '180 days',
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.ai_clients (household_id);
create index on public.ai_clients (created_by);

create table public.ai_access_log (
  id bigint generated always as identity primary key,
  client_id uuid not null references public.ai_clients(id) on delete cascade,
  person_id uuid references public.people(id) on delete set null,
  tool text not null,
  request jsonb not null default '{}',
  row_count int,
  ok boolean not null default true,
  created_at timestamptz not null default now()
);
create index on public.ai_access_log (client_id, created_at desc);
create index on public.ai_access_log (person_id);

-- Things a key skips unless it has allow_sensitive. Marking a biomarker covers all of its results, and marking a
-- supplement covers all of its history, including rows added later.
create table public.sensitive_items (
  person_id uuid not null references public.people(id) on delete cascade,
  kind text not null check (kind in ('biomarker', 'event', 'genetic_variant', 'note', 'supplement', 'routine')),
  item_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (person_id, kind, item_id)
);

alter table public.ai_clients enable row level security;
alter table public.ai_access_log enable row level security;
alter table public.sensitive_items enable row level security;
revoke all on public.ai_clients, public.ai_access_log, public.sensitive_items from anon, authenticated;
grant select, insert on public.ai_clients to authenticated;
grant update (name, person_ids, categories, allow_sensitive, expires_at, revoked_at) on public.ai_clients to authenticated;
grant select on public.ai_access_log to authenticated;
grant select, insert, delete on public.sensitive_items to authenticated;

create policy "admins read ai_clients" on public.ai_clients for select to authenticated
  using (private.is_household_member(household_id, true));
create policy "admins insert ai_clients" on public.ai_clients for insert to authenticated
  with check (private.is_household_member(household_id, true));
create policy "admins update ai_clients" on public.ai_clients for update to authenticated
  using (private.is_household_member(household_id, true)) with check (private.is_household_member(household_id, true));
create policy "admins read ai_access_log" on public.ai_access_log for select to authenticated
  using (exists (select 1 from public.ai_clients c where c.id = client_id));
create policy "read sensitive_items" on public.sensitive_items for select to authenticated
  using (private.can_access_person(person_id));
create policy "insert sensitive_items" on public.sensitive_items for insert to authenticated
  with check (private.can_access_person(person_id, true));
create policy "delete sensitive_items" on public.sensitive_items for delete to authenticated
  using (private.can_access_person(person_id, true));

-- A revoked key stays revoked.
create function private.keep_ai_client_revoked() returns trigger language plpgsql set search_path = '' as $$
begin
  if old.revoked_at is not null then new.revoked_at = old.revoked_at; end if;
  return new;
end; $$;
create trigger ai_clients_keep_revoked before update on public.ai_clients
  for each row execute function private.keep_ai_client_revoked();

-- ---------- the login the server uses ----------
-- Its password is random, is never shown, and is kept in Vault for the server to read.
do $$
declare pw text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  execute format('create role ai_reader login noinherit connection limit 20 password %L', pw);
  perform vault.create_secret(pw, 'ai_reader_password', 'Login used by the health-mcp edge function');
end $$;
alter role ai_reader set default_transaction_read_only = on;
alter role ai_reader set statement_timeout = '10s';

-- ---------- what the caller's key allows ----------
create function private.ai_client() returns setof public.ai_clients
language sql stable security definer set search_path = '' as $$
  select * from public.ai_clients
  where key_hash = current_setting('app.ai_key_hash', true) and revoked_at is null and expires_at > now();
$$;

create function private.ai_can_read(p uuid, category text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.ai_client() c
    join public.people pe on pe.id = p and pe.household_id = c.household_id
    where p = any (c.person_ids) and category = any (c.categories)
  );
$$;

create function private.ai_hidden(p uuid, item_kind text, item uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select item is not null
    and not coalesce((select c.allow_sensitive from private.ai_client() c), false)
    and exists (select 1 from public.sensitive_items s where s.person_id = p and s.kind = item_kind and s.item_id = item);
$$;

create function private.ai_marker_category(b uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case when (select category from public.biomarkers where id = b) in ('body_composition', 'Body measurements (Fit3D)')
    then 'body_scans' else 'labs' end;
$$;

create function private.ai_event_category(t public.event_type) returns text
language sql immutable set search_path = '' as $$
  select case t when 'lab_draw' then 'labs' when 'dexa' then 'body_scans' when 'genetic_test' then 'genetics' else 'events' end;
$$;

-- The people a key covers, without names or birth dates, and how many marked items it is not being shown.
create function private.ai_people() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id', pe.id, 'sex', pe.sex, 'age', extract(year from age(pe.birth_date))::int,
    'items_withheld', case when c.allow_sensitive then 0 else (
      select count(*) from public.sensitive_items s where s.person_id = pe.id and case s.kind
        when 'biomarker' then private.ai_marker_category(s.item_id) = any (c.categories)
          and exists (select 1 from public.measurements m where m.person_id = pe.id and m.biomarker_id = s.item_id)
        when 'event' then exists (select 1 from public.events e where e.id = s.item_id and private.ai_event_category(e.event_type) = any (c.categories))
        when 'genetic_variant' then 'genetics' = any (c.categories) and exists (select 1 from public.genetic_variants g where g.id = s.item_id)
        when 'note' then 'notes' = any (c.categories) and exists (select 1 from public.notes n where n.id = s.item_id)
        when 'supplement' then 'supplements' = any (c.categories) and exists (select 1 from public.intervention_catalog i where i.id = s.item_id)
        else 'supplements' = any (c.categories) and exists (select 1 from public.interventions i where i.id = s.item_id)
      end) end
  ) order by pe.created_at), '[]')
  from private.ai_client() c join public.people pe on pe.id = any (c.person_ids) and pe.household_id = c.household_id;
$$;

-- Null when the key is not valid. The server calls this before every request.
create function private.ai_session() returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('categories', c.categories, 'too_many', (
    select count(*) >= 120 from public.ai_access_log l where l.client_id = c.id and l.created_at > now() - interval '1 minute'))
  from private.ai_client() c;
$$;

-- The only thing ai_reader can write.
create function private.ai_log(p_tool text, p_person uuid, p_request jsonb, p_rows int, p_ok boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare c uuid;
begin
  select id into c from private.ai_client();
  if c is null then raise exception 'invalid key'; end if;
  insert into public.ai_access_log (client_id, person_id, tool, request, row_count, ok)
  values (c, (select id from public.people where id = p_person), left(p_tool, 100), case when length(p_request::text) > 2000 then '{"too_long": true}' else p_request end, p_rows, p_ok);
  update public.ai_clients set last_used_at = now() where id = c;
end; $$;

revoke all on function private.keep_ai_client_revoked(), private.ai_client(), private.ai_can_read(uuid, text), private.ai_hidden(uuid, text, uuid),
  private.ai_marker_category(uuid), private.ai_event_category(public.event_type), private.ai_people(), private.ai_session(),
  private.ai_log(text, uuid, jsonb, int, boolean) from public;
grant usage on schema public, private to ai_reader;
grant execute on function private.ai_client(), private.ai_can_read(uuid, text), private.ai_hidden(uuid, text, uuid),
  private.ai_marker_category(uuid), private.ai_event_category(public.event_type), private.ai_people(), private.ai_session(),
  private.ai_log(text, uuid, jsonb, int, boolean) to ai_reader;

-- ---------- read rules ----------
grant select on public.events, public.measurements, public.dexa_regions, public.targets, public.notes, public.interventions,
  public.intervention_catalog, public.genetic_variants, public.biomarkers, public.unit_conversions to ai_reader;
grant select (id, household_id, name, specialty) on public.practitioners to ai_reader;
grant select (id, household_id, name, kind) on public.facilities to ai_reader;

create policy "ai reads events" on public.events for select to ai_reader
  using (private.ai_can_read(person_id, private.ai_event_category(event_type)) and not private.ai_hidden(person_id, 'event', id));
create policy "ai reads measurements" on public.measurements for select to ai_reader
  using (private.ai_can_read(person_id, private.ai_marker_category(biomarker_id))
    and not private.ai_hidden(person_id, 'biomarker', biomarker_id) and not private.ai_hidden(person_id, 'event', event_id));
create policy "ai reads targets" on public.targets for select to ai_reader
  using (private.ai_can_read(person_id, private.ai_marker_category(biomarker_id)) and not private.ai_hidden(person_id, 'biomarker', biomarker_id));
create policy "ai reads dexa_regions" on public.dexa_regions for select to ai_reader
  using (private.ai_can_read(person_id, 'body_scans') and not private.ai_hidden(person_id, 'event', event_id));
create policy "ai reads genetic_variants" on public.genetic_variants for select to ai_reader
  using (private.ai_can_read(person_id, 'genetics') and not private.ai_hidden(person_id, 'genetic_variant', id));
create policy "ai reads intervention_catalog" on public.intervention_catalog for select to ai_reader
  using (private.ai_can_read(person_id, 'supplements') and not private.ai_hidden(person_id, 'supplement', id));
create policy "ai reads interventions" on public.interventions for select to ai_reader
  using (private.ai_can_read(person_id, 'supplements') and not private.ai_hidden(person_id, 'supplement', catalog_id)
    and not private.ai_hidden(person_id, 'routine', id));
-- A note is only readable when the thing it is about is readable too.
create policy "ai reads notes" on public.notes for select to ai_reader
  using (private.ai_can_read(person_id, 'notes') and not private.ai_hidden(person_id, 'note', id)
    and (biomarker_id is null or (private.ai_can_read(person_id, private.ai_marker_category(biomarker_id))
      and not private.ai_hidden(person_id, 'biomarker', biomarker_id)))
    and (dexa_region is null or private.ai_can_read(person_id, 'body_scans'))
    and (measurement_id is null or exists (select 1 from public.measurements m where m.id = measurement_id))
    and (event_id is null or exists (select 1 from public.events e where e.id = event_id)));
create policy "ai reads biomarkers" on public.biomarkers for select to ai_reader
  using (household_id is null or household_id = (select c.household_id from private.ai_client() c));
create policy "ai reads conversions" on public.unit_conversions for select to ai_reader
  using ((select true from private.ai_client()));
create policy "ai reads practitioners" on public.practitioners for select to ai_reader
  using (household_id = (select c.household_id from private.ai_client() c));
create policy "ai reads facilities" on public.facilities for select to ai_reader
  using (household_id = (select c.household_id from private.ai_client() c));

-- APOE starts out marked as sensitive, as agreed in the plan.
insert into public.sensitive_items (person_id, kind, item_id)
select person_id, 'genetic_variant', id from public.genetic_variants where upper(gene) = 'APOE'
on conflict do nothing;
