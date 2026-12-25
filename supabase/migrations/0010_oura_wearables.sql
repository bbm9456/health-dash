-- Oura Ring wearable data layer (Phase 1).
-- Kept completely separate from public.measurements so daily wearable readings never compete with labs
-- for "latest result", never bloat measurements, and are not exposed to AI keys (ai_reader).
--
-- Tables:
--   public.oura_connections          - per-person OAuth connection metadata (no tokens)
--   private.oura_tokens              - encrypted access + single-use refresh tokens (never exposed to Data API)
--   private.oura_oauth_states        - short-lived CSRF state tokens for OAuth authorize/callback
--   private.oura_events              - incoming webhook event queue processed asynchronously
--   private.oura_webhook_subscriptions - app-level webhook subscriptions & expiration tracking
--   public.wearable_records          - raw Oura API records (lossless JSONB)
--   public.wearable_daily            - normalized daily metrics keyed to public.biomarkers for charts, targets & notes

-- ---------- connection metadata (safe to read in app) ----------
create table public.oura_connections (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null unique references public.people(id) on delete cascade,
  oura_user_id text unique,
  status text not null default 'connected'
    check (status in ('connected', 'syncing', 'reconnect_needed', 'disconnected', 'error')),
  scopes text[] not null default '{}',
  endpoint_access jsonb not null default '{}', -- records which Oura endpoints succeeded vs 403/401
  ring_info jsonb not null default '{}',       -- model, firmware, color, size from ring_configuration
  personal_info jsonb not null default '{}',   -- age, biological_sex, height, weight (never overwrites DEXA)
  connected_by uuid references auth.users(id) on delete set null,
  connected_at timestamptz not null default now(),
  last_synced_at timestamptz,
  backfill_oldest_day date,
  backfill_completed_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);
create index oura_connections_connected_by_idx on public.oura_connections (connected_by);
create index oura_connections_status_idx on public.oura_connections (status);

create trigger oura_connections_touch before update on public.oura_connections
  for each row execute function private.touch_updated_at();

-- ---------- encrypted tokens (private schema; never exposed to browser or ai_reader) ----------
create table private.oura_tokens (
  person_id uuid primary key references public.people(id) on delete cascade,
  access_token_enc text not null,
  refresh_token_enc text not null,
  expires_at timestamptz not null,
  token_version int not null default 1,
  refresh_locked_until timestamptz,
  updated_at timestamptz not null default now()
);

create trigger oura_tokens_touch before update on private.oura_tokens
  for each row execute function private.touch_updated_at();

-- ---------- OAuth CSRF states (private schema) ----------
create table private.oura_oauth_states (
  state text primary key,
  person_id uuid not null references public.people(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  redirect_uri text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '15 minutes'
);
create index oura_oauth_states_person_idx on private.oura_oauth_states (person_id);
create index oura_oauth_states_user_idx on private.oura_oauth_states (user_id);
create index oura_oauth_states_expires_idx on private.oura_oauth_states (expires_at);

-- ---------- raw lossless wearable records ----------
create table public.wearable_records (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  source text not null default 'oura',
  data_type text not null,      -- sleep, daily_sleep, daily_readiness, daily_activity, daily_stress, daily_resilience, daily_cardiovascular_age, vo2_max, daily_spo2, workout, session, enhanced_tag, rest_mode_period, sleep_time, ring_configuration, heartrate_daily
  external_id text not null,    -- Oura document id (or day for heartrate_daily)
  day date,                     -- Oura calendar day YYYY-MM-DD when applicable
  recorded_at timestamptz,
  payload jsonb not null,
  synced_at timestamptz not null default now(),
  unique (person_id, source, data_type, external_id)
);
create index wearable_records_person_type_day_idx on public.wearable_records (person_id, data_type, day desc);
create index wearable_records_person_day_idx on public.wearable_records (person_id, day desc);

-- ---------- normalized daily metrics for charts ----------
create table public.wearable_daily (
  id uuid primary key default gen_random_uuid(),
  person_id uuid not null references public.people(id) on delete cascade,
  day date not null,
  biomarker_id uuid not null references public.biomarkers(id) on delete cascade,
  metric_slug text not null,
  source text not null default 'oura',
  value numeric,
  value_text text,
  unit text,
  record_id uuid references public.wearable_records(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (person_id, day, metric_slug, source)
);
create index wearable_daily_person_metric_day_idx on public.wearable_daily (person_id, metric_slug, day desc);
create index wearable_daily_person_day_idx on public.wearable_daily (person_id, day desc);
create index wearable_daily_biomarker_idx on public.wearable_daily (biomarker_id);
create index wearable_daily_record_idx on public.wearable_daily (record_id);

create trigger wearable_daily_touch before update on public.wearable_daily
  for each row execute function private.touch_updated_at();

-- ---------- webhook event queue (private schema) ----------
create table private.oura_events (
  id bigint generated always as identity primary key,
  event_type text not null check (event_type in ('create', 'update', 'delete')),
  data_type text not null,
  object_id text not null,
  oura_user_id text not null,
  event_time timestamptz,
  raw_payload jsonb not null,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'done', 'failed', 'ignored')),
  attempts int not null default 0,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index oura_events_queue_idx on private.oura_events (status, received_at)
  where status in ('pending', 'failed');
create index oura_events_user_idx on private.oura_events (oura_user_id, received_at desc);

-- ---------- app-level webhook subscriptions (private schema) ----------
create table private.oura_webhook_subscriptions (
  subscription_id text primary key,
  data_type text not null,
  event_type text not null check (event_type in ('create', 'update', 'delete')),
  callback_url text not null,
  expiration_time timestamptz,
  updated_at timestamptz not null default now(),
  unique (data_type, event_type)
);

create trigger oura_webhook_subscriptions_touch before update on private.oura_webhook_subscriptions
  for each row execute function private.touch_updated_at();

-- ---------- Row Level Security & explicit privileges ----------
alter table public.oura_connections enable row level security;
alter table public.wearable_records enable row level security;
alter table public.wearable_daily enable row level security;

-- Defense in depth on private tables (accessed only by service_role in Edge Functions)
alter table private.oura_tokens enable row level security;
alter table private.oura_oauth_states enable row level security;
alter table private.oura_events enable row level security;
alter table private.oura_webhook_subscriptions enable row level security;

revoke all on public.oura_connections, public.wearable_records, public.wearable_daily from public, anon, authenticated, ai_reader;
revoke all on private.oura_tokens, private.oura_oauth_states, private.oura_events, private.oura_webhook_subscriptions from public, anon, authenticated, ai_reader;

-- Browser can read wearable data for accessible people; writes go through authenticated Edge Functions.
grant select on public.oura_connections, public.wearable_records, public.wearable_daily to authenticated;

create policy "read oura_connections" on public.oura_connections for select to authenticated
  using ((select private.can_access_person(person_id)));

create policy "read wearable_records" on public.wearable_records for select to authenticated
  using ((select private.can_access_person(person_id)));

create policy "read wearable_daily" on public.wearable_daily for select to authenticated
  using ((select private.can_access_person(person_id)));

-- ---------- Helper RPCs for Edge Functions ----------
-- Lets authenticated Edge Functions verify edit rights cleanly under the caller's JWT.
create or replace function public.can_edit_person(p_person uuid)
returns boolean language sql stable security invoker set search_path = '' as $$
  select private.can_access_person(p_person, true);
$$;
revoke all on function public.can_edit_person(uuid) from public, anon;
grant execute on function public.can_edit_person(uuid) to authenticated;

create or replace function public.is_household_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.household_members hm
    where hm.user_id = (select auth.uid()) and hm.role = 'admin'
  );
$$;
revoke all on function public.is_household_admin() from public, anon;
grant execute on function public.is_household_admin() to authenticated;

-- Atomic single-use token refresh lock (callable only by service_role).
create or replace function private.acquire_oura_refresh_lock(p_person uuid, p_lease_seconds int default 30)
returns boolean language plpgsql set search_path = '' as $$
declare updated_count int;
begin
  update private.oura_tokens
  set refresh_locked_until = now() + make_interval(secs => p_lease_seconds)
  where person_id = p_person
    and (refresh_locked_until is null or refresh_locked_until < now());
  get diagnostics updated_count = row_count;
  return updated_count = 1;
end; $$;
revoke all on function private.acquire_oura_refresh_lock(uuid, int) from public, anon, authenticated, ai_reader;

-- ---------- Keep wearable targets & notes hidden from AI keys ----------
-- Wearable biomarkers use categories 'wearable_sleep' and 'wearable_activity', so mapping them
-- to 'wearables' ensures existing AI keys (which only allow labs/body_scans/supplements/events/genetics/notes)
-- cannot read targets or notes attached to wearable metrics.
create or replace function private.ai_marker_category(b uuid) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when (select category from public.biomarkers where id = b) in ('body_composition', 'Body measurements (Fit3D)') then 'body_scans'
    when (select category from public.biomarkers where id = b) in ('wearable_sleep', 'wearable_activity', 'wearable') then 'wearables'
    else 'labs'
  end;
$$;

-- ---------- Seed Oura daily metrics in the biomarker catalog ----------
-- Gives every daily metric a canonical catalog entry so personal targets and notes work identically to labs.
insert into public.biomarkers (slug, name, short_name, category, canonical_unit, loinc_codes, description, sort_order)
values
  -- Sleep & recovery
  ('oura_hrv', 'Nightly HRV (RMSSD)', 'HRV', 'wearable_sleep', 'ms', '{}', 'Average heart rate variability during primary sleep period (Oura)', 400),
  ('oura_lowest_hr', 'Lowest Nightly Heart Rate', 'Lowest HR', 'wearable_sleep', 'bpm', '{}', 'Lowest heart rate recorded during primary sleep period (Oura)', 401),
  ('oura_avg_hr', 'Average Nightly Heart Rate', 'Avg Sleep HR', 'wearable_sleep', 'bpm', '{}', 'Average heart rate during primary sleep period (Oura)', 402),
  ('oura_breathing_rate', 'Nightly Breathing Rate', 'Breathing', 'wearable_sleep', 'br/min', '{}', 'Average respiratory rate during primary sleep period (Oura)', 403),
  ('oura_sleep_score', 'Oura Sleep Score', 'Sleep Score', 'wearable_sleep', 'score', '{}', 'Oura daily sleep score (0–100)', 404),
  ('oura_readiness_score', 'Oura Readiness Score', 'Readiness', 'wearable_sleep', 'score', '{}', 'Oura daily readiness score (0–100)', 405),
  ('oura_sleep_duration', 'Total Sleep Duration', 'Total Sleep', 'wearable_sleep', 'hr', '{}', 'Total time asleep during primary sleep period (Oura)', 406),
  ('oura_deep_sleep', 'Deep Sleep', 'Deep Sleep', 'wearable_sleep', 'min', '{}', 'Deep (slow-wave) sleep duration during primary sleep period (Oura)', 407),
  ('oura_rem_sleep', 'REM Sleep', 'REM Sleep', 'wearable_sleep', 'min', '{}', 'REM sleep duration during primary sleep period (Oura)', 408),
  ('oura_light_sleep', 'Light Sleep', 'Light Sleep', 'wearable_sleep', 'min', '{}', 'Light sleep duration during primary sleep period (Oura)', 409),
  ('oura_awake_time', 'Awake Time in Bed', 'Awake', 'wearable_sleep', 'min', '{}', 'Time spent awake during primary sleep period (Oura)', 410),
  ('oura_sleep_latency', 'Sleep Latency', 'Latency', 'wearable_sleep', 'min', '{}', 'Time taken to fall asleep (Oura)', 411),
  ('oura_sleep_efficiency', 'Sleep Efficiency', 'Efficiency', 'wearable_sleep', '%', '{}', 'Percentage of time in bed spent asleep (Oura)', 412),
  ('oura_bedtime_start', 'Bedtime', 'Bedtime', 'wearable_sleep', 'hr', '{}', 'Primary sleep bedtime relative to midnight (negative = before midnight)', 413),
  ('oura_bedtime_end', 'Wake Time', 'Wake Time', 'wearable_sleep', 'hr', '{}', 'Primary sleep wake time (hours past midnight)', 414),
  ('oura_temp_deviation', 'Temperature Deviation', 'Temp Dev', 'wearable_sleep', '°C', '{}', 'Skin temperature difference from personal baseline, not absolute body temperature (Oura)', 415),
  ('oura_temp_trend', 'Temperature Trend Deviation', 'Temp Trend', 'wearable_sleep', '°C', '{}', 'Multi-day skin temperature trend deviation from baseline (Oura)', 416),
  ('oura_spo2', 'Nightly Blood Oxygen (SpO2)', 'SpO2', 'wearable_sleep', '%', '{}', 'Average blood oxygen saturation during sleep (Gen 3+ Oura)', 417),
  ('oura_bdi', 'Breathing Disturbance Index', 'BDI', 'wearable_sleep', 'events/hr', '{}', 'Average breathing disturbances per hour of sleep (Oura)', 418),
  ('oura_stress_high', 'Daytime High Stress', 'High Stress', 'wearable_sleep', 'min', '{}', 'Minutes spent in physiological high-stress state during the day (Oura)', 419),
  ('oura_recovery_high', 'Daytime High Recovery', 'High Recovery', 'wearable_sleep', 'min', '{}', 'Minutes spent in physiological high-recovery state during the day (Oura)', 420),
  ('oura_resilience_level', 'Resilience Level', 'Resilience', 'wearable_sleep', 'level', '{}', 'Oura resilience tier (1 limited, 2 adequate, 3 solid, 4 strong, 5 exceptional)', 421),

  -- Activity & cardiovascular estimates (separate from lab / DEXA markers)
  ('oura_activity_score', 'Oura Activity Score', 'Activity Score', 'wearable_activity', 'score', '{}', 'Oura daily activity score (0–100)', 430),
  ('oura_steps', 'Daily Steps', 'Steps', 'wearable_activity', 'steps', '{}', 'Daily step count recorded by Oura Ring', 431),
  ('oura_active_calories', 'Active Calories', 'Active Cal', 'wearable_activity', 'kcal', '{}', 'Active calories burned (Oura)', 432),
  ('oura_total_calories', 'Total Calories', 'Total Cal', 'wearable_activity', 'kcal', '{}', 'Total daily calories burned (Oura)', 433),
  ('oura_active_time', 'Active Time', 'Active Time', 'wearable_activity', 'min', '{}', 'Medium and high intensity active minutes (Oura)', 434),
  ('oura_inactive_time', 'Inactive Time', 'Inactive', 'wearable_activity', 'min', '{}', 'Sedentary / inactive minutes (Oura)', 435),
  ('oura_non_wear_time', 'Non-Wear Time', 'Non-Wear', 'wearable_activity', 'min', '{}', 'Minutes ring was not worn (Oura)', 436),
  ('oura_vo2_max', 'Oura VO2 Max Estimate', 'Oura VO2max', 'wearable_activity', 'mL/kg/min', '{}', 'Oura estimated VO2 max (kept separate from lab/DexaFit tests)', 437),
  ('oura_vascular_age', 'Cardiovascular Age', 'Vascular Age', 'wearable_activity', 'yrs', '{}', 'Oura estimated vascular age', 438),
  ('oura_pwv', 'Pulse Wave Velocity', 'PWV', 'wearable_activity', 'm/s', '{}', 'Oura estimated pulse wave velocity', 439)
on conflict (slug) do nothing;
