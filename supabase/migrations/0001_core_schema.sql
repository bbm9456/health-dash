-- Health Dash core schema
-- Access model:
--   households group family members and shared reference data (doctors, facilities, lab name aliases).
--   household_members.role = 'admin' -> full read/write on every person in the household.
--   household_members.role = 'member' -> sees household reference data, plus only the people
--   granted to them in person_access (viewer or editor).

create extension if not exists "pgcrypto";

create schema if not exists private;

-- ---------- enums ----------
create type public.household_role as enum ('admin', 'member');
create type public.person_role as enum ('viewer', 'editor');
create type public.event_type as enum (
  'visit', 'lab_draw', 'imaging', 'dexa', 'procedure', 'diagnosis',
  'vaccination', 'hospitalization', 'genetic_test', 'other'
);
create type public.intervention_kind as enum ('supplement', 'medication', 'exercise', 'diet', 'sleep', 'other');
create type public.document_status as enum ('uploaded', 'extracting', 'needs_review', 'imported', 'failed');

-- ---------- households ----------
create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create table public.household_members (
  household_id uuid not null references public.households(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.household_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (household_id, user_id)
);
create index on public.household_members (user_id);

-- ---------- people ----------
create table public.people (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  display_name text not null,
  birth_date date,
  sex text check (sex in ('male', 'female', 'other')),
  color text,
  notes text,
  created_at timestamptz not null default now()
);
create index on public.people (household_id);

create table public.person_access (
  person_id uuid not null references public.people(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role public.person_role not null default 'viewer',
  created_at timestamptz not null default now(),
  primary key (person_id, user_id)
);
create index on public.person_access (user_id);

-- ---------- access helpers (security definer, outside the exposed schema) ----------
create or replace function private.is_household_member(h uuid, admin_only boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.household_members hm
    where hm.household_id = h
      and hm.user_id = (select auth.uid())
      and (not admin_only or hm.role = 'admin')
  );
$$;

create or replace function private.can_access_person(p uuid, need_write boolean default false)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.people pe
    join public.household_members hm on hm.household_id = pe.household_id
    where pe.id = p and hm.user_id = (select auth.uid()) and hm.role = 'admin'
  ) or exists (
    select 1 from public.person_access pa
    where pa.person_id = p and pa.user_id = (select auth.uid())
      and (not need_write or pa.role = 'editor')
  );
$$;

revoke all on function private.is_household_member(uuid, boolean) from public;
revoke all on function private.can_access_person(uuid, boolean) from public;
grant usage on schema private to authenticated;
grant execute on function private.is_household_member(uuid, boolean) to authenticated;
grant execute on function private.can_access_person(uuid, boolean) to authenticated;

-- ---------- reference data shared within a household ----------
create table public.facilities (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  kind text, -- clinic, hospital, lab, imaging center...
  address text,
  phone text,
  notes text,
  created_at timestamptz not null default now()
);
create index on public.facilities (household_id);

create table public.practitioners (
  id uuid primary key default gen_random_uuid(),
  household_id uuid not null references public.households(id) on delete cascade,
  name text not null,
  specialty text,
  facility_id uuid references public.facilities(id) on delete set null,
  phone text,
  notes text,
  created_at timestamptz not null default now()
);
create index on public.practitioners (household_id);
create index on public.practitioners (facility_id);

-- ---------- biomarker catalog (global, seeded) ----------
create table public.biomarkers (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  short_name text,
  category text not null, -- lipids, metabolic, cbc, hormones, body_composition, ...
  canonical_unit text,
  loinc_codes text[] not null default '{}',
  description text,
  sort_order int not null default 0,
  household_id uuid references public.households(id) on delete cascade, -- null = global; set = custom marker
  created_at timestamptz not null default now()
);
create index on public.biomarkers (household_id);

create table public.biomarker_aliases (
  id uuid primary key default gen_random_uuid(),
  biomarker_id uuid not null references public.biomarkers(id) on delete cascade,
  alias text not null,
  lab_provider text, -- null = any lab
  household_id uuid references public.households(id) on delete cascade, -- null = global
  created_at timestamptz not null default now()
);
create unique index biomarker_aliases_unique
  on public.biomarker_aliases (lower(alias), coalesce(lab_provider, ''), coalesce(household_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index on public.biomarker_aliases (biomarker_id);
create index on public.biomarker_aliases (household_id);

-- value_in_canonical = value * factor (+ offset)
create table public.unit_conversions (
  id uuid primary key default gen_random_uuid(),
  biomarker_id uuid not null references public.biomarkers(id) on delete cascade,
  from_unit text not null,
  factor numeric not null,
  "offset" numeric not null default 0,
  unique (biomarker_id, from_unit)
);

-- ---------- documents (original PDFs / spreadsheets) ----------
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  storage_path text not null unique,
  filename text not null,
  mime_type text,
  size_bytes bigint,
  status public.document_status not null default 'uploaded',
  extracted jsonb, -- raw extraction result awaiting review
  extraction_error text,
  uploaded_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.documents (person_id);

-- ---------- events: the unified timeline ----------
create table public.events (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  event_type public.event_type not null,
  occurred_on date not null,
  ended_on date,
  title text not null,
  practitioner_id uuid references public.practitioners(id) on delete set null,
  facility_id uuid references public.facilities(id) on delete set null,
  summary text,      -- visit notes / free text
  findings text,     -- imaging findings, exam findings
  impression text,   -- impression / diagnosis / conclusion
  details jsonb not null default '{}', -- type-specific: modality, body_part, icd codes, lab provider...
  document_id uuid references public.documents(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.events (person_id, occurred_on desc);
create index on public.events (practitioner_id);
create index on public.events (facility_id);
create index on public.events (document_id);

-- ---------- measurements: labs, DEXA metrics, vitals ----------
create table public.measurements (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  biomarker_id uuid references public.biomarkers(id) on delete set null, -- null until matched
  measured_on date not null,
  raw_name text not null,          -- name exactly as the lab printed it
  lab_provider text,               -- Labcorp, Quest, ...
  value numeric,
  value_text text,                 -- for non-numeric results ("Negative", "<0.5")
  unit text,
  value_canonical numeric,         -- converted into biomarker.canonical_unit
  ref_low numeric,                 -- this lab's range, in the original unit
  ref_high numeric,
  ref_text text,
  flag text,                       -- H, L, A as printed
  document_id uuid references public.documents(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.measurements (person_id, biomarker_id, measured_on);
create index on public.measurements (event_id);
create index on public.measurements (biomarker_id);
create index on public.measurements (document_id);

-- ---------- personal target ranges ----------
create table public.targets (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  biomarker_id uuid not null references public.biomarkers(id) on delete cascade,
  target_low numeric,   -- in canonical unit
  target_high numeric,
  effective_from date not null default current_date,
  note text,
  created_at timestamptz not null default now(),
  check (target_low is not null or target_high is not null)
);
create index on public.targets (person_id, biomarker_id, effective_from);
create index on public.targets (biomarker_id);

-- ---------- notes: on a single result, a whole series, or an event ----------
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  measurement_id uuid references public.measurements(id) on delete cascade,
  biomarker_id uuid references public.biomarkers(id) on delete cascade,
  event_id uuid references public.events(id) on delete cascade,
  noted_on date not null default current_date,
  body text not null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.notes (person_id, biomarker_id);
create index on public.notes (measurement_id);
create index on public.notes (event_id);
create index on public.notes (biomarker_id);

-- ---------- interventions: supplements, meds, routines ----------
create table public.interventions (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  kind public.intervention_kind not null,
  name text not null,
  dose text,
  frequency text,
  details text,
  started_on date not null,
  stopped_on date,
  reason text,
  practitioner_id uuid references public.practitioners(id) on delete set null,
  created_at timestamptz not null default now(),
  check (stopped_on is null or stopped_on >= started_on)
);
create index on public.interventions (person_id, started_on);
create index on public.interventions (practitioner_id);

-- ---------- genetics ----------
create table public.genetic_variants (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  rsid text,
  gene text,
  genotype text,
  interpretation text,
  significance text,
  source text, -- 23andMe, Ancestry, clinical panel...
  document_id uuid references public.documents(id) on delete set null,
  created_at timestamptz not null default now()
);
create index on public.genetic_variants (person_id, gene);
create index on public.genetic_variants (document_id);

-- ---------- updated_at ----------
create or replace function private.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end; $$;
create trigger events_touch before update on public.events
  for each row execute function private.touch_updated_at();

-- ---------- row level security ----------
alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.people enable row level security;
alter table public.person_access enable row level security;
alter table public.facilities enable row level security;
alter table public.practitioners enable row level security;
alter table public.biomarkers enable row level security;
alter table public.biomarker_aliases enable row level security;
alter table public.unit_conversions enable row level security;
alter table public.documents enable row level security;
alter table public.events enable row level security;
alter table public.measurements enable row level security;
alter table public.targets enable row level security;
alter table public.notes enable row level security;
alter table public.interventions enable row level security;
alter table public.genetic_variants enable row level security;

-- households
create policy "members read household" on public.households for select to authenticated
  using (private.is_household_member(id));
create policy "admins update household" on public.households for update to authenticated
  using (private.is_household_member(id, true)) with check (private.is_household_member(id, true));

-- household_members
create policy "members read membership" on public.household_members for select to authenticated
  using (private.is_household_member(household_id));
create policy "admins manage membership" on public.household_members for all to authenticated
  using (private.is_household_member(household_id, true))
  with check (private.is_household_member(household_id, true));

-- people
create policy "read accessible people" on public.people for select to authenticated
  using (private.can_access_person(id));
create policy "admins insert people" on public.people for insert to authenticated
  with check (private.is_household_member(household_id, true));
create policy "editors update people" on public.people for update to authenticated
  using (private.can_access_person(id, true)) with check (private.is_household_member(household_id));
create policy "admins delete people" on public.people for delete to authenticated
  using (private.is_household_member(household_id, true));

-- person_access (only household admins grant access)
create policy "read own or admin" on public.person_access for select to authenticated
  using (user_id = (select auth.uid()) or exists (
    select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)));
create policy "admins manage access" on public.person_access for all to authenticated
  using (exists (select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)))
  with check (exists (select 1 from public.people pe where pe.id = person_id and private.is_household_member(pe.household_id, true)));

-- household reference data
create policy "members read facilities" on public.facilities for select to authenticated
  using (private.is_household_member(household_id));
create policy "members write facilities" on public.facilities for all to authenticated
  using (private.is_household_member(household_id)) with check (private.is_household_member(household_id));
create policy "members read practitioners" on public.practitioners for select to authenticated
  using (private.is_household_member(household_id));
create policy "members write practitioners" on public.practitioners for all to authenticated
  using (private.is_household_member(household_id)) with check (private.is_household_member(household_id));

-- biomarker catalog: global rows readable by everyone signed in; custom rows by household
create policy "read biomarkers" on public.biomarkers for select to authenticated
  using (household_id is null or private.is_household_member(household_id));
create policy "write custom biomarkers" on public.biomarkers for all to authenticated
  using (household_id is not null and private.is_household_member(household_id))
  with check (household_id is not null and private.is_household_member(household_id));
create policy "read aliases" on public.biomarker_aliases for select to authenticated
  using (household_id is null or private.is_household_member(household_id));
create policy "write household aliases" on public.biomarker_aliases for all to authenticated
  using (household_id is not null and private.is_household_member(household_id))
  with check (household_id is not null and private.is_household_member(household_id));
create policy "read conversions" on public.unit_conversions for select to authenticated using (true);

-- person-scoped health data: read with any access, write with editor/admin
do $$
declare t text;
begin
  foreach t in array array['documents','events','measurements','targets','notes','interventions','genetic_variants']
  loop
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using (private.can_access_person(person_id))', t);
    execute format('create policy "insert %1$s" on public.%1$I for insert to authenticated with check (private.can_access_person(person_id, true))', t);
    execute format('create policy "update %1$s" on public.%1$I for update to authenticated using (private.can_access_person(person_id, true)) with check (private.can_access_person(person_id, true))', t);
    execute format('create policy "delete %1$s" on public.%1$I for delete to authenticated using (private.can_access_person(person_id, true))', t);
  end loop;
end $$;

-- ---------- RPCs ----------
-- First-run: create a household with the caller as admin.
create or replace function public.create_household(p_name text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare h uuid;
begin
  if (select auth.uid()) is null then raise exception 'not signed in'; end if;
  insert into public.households (name, created_by) values (p_name, (select auth.uid())) returning id into h;
  insert into public.household_members (household_id, user_id, role) values (h, (select auth.uid()), 'admin');
  return h;
end; $$;
revoke all on function public.create_household(text) from public, anon;
grant execute on function public.create_household(text) to authenticated;

-- Admin shares a person with another signed-up user by email.
create or replace function public.share_person(p_person uuid, p_email text, p_role public.person_role)
returns void language plpgsql security definer set search_path = '' as $$
declare h uuid; u uuid;
begin
  select household_id into h from public.people where id = p_person;
  if h is null or not private.is_household_member(h, true) then raise exception 'not allowed'; end if;
  select id into u from auth.users where lower(email) = lower(p_email);
  if u is null then raise exception 'That person needs to sign up first'; end if;
  insert into public.household_members (household_id, user_id, role) values (h, u, 'member')
    on conflict do nothing;
  insert into public.person_access (person_id, user_id, role) values (p_person, u, p_role)
    on conflict (person_id, user_id) do update set role = excluded.role;
end; $$;
revoke all on function public.share_person(uuid, text, public.person_role) from public, anon;
grant execute on function public.share_person(uuid, text, public.person_role) to authenticated;

-- ---------- storage: private bucket, path = <person_id>/<file> ----------
insert into storage.buckets (id, name, public) values ('documents', 'documents', false)
  on conflict (id) do nothing;

create policy "read person documents" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and private.can_access_person(((storage.foldername(name))[1])::uuid));
create policy "upload person documents" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and private.can_access_person(((storage.foldername(name))[1])::uuid, true));
create policy "delete person documents" on storage.objects for delete to authenticated
  using (bucket_id = 'documents' and private.can_access_person(((storage.foldername(name))[1])::uuid, true));
