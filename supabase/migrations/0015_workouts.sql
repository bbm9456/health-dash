-- Strength workouts logged in the gym app (/gym). The phone makes every id, so a workout logged with no signal can be sent
-- later, and sent twice, without making a second copy. Weights are in pounds.
create table public.exercises (
  id uuid primary key,
  person_id uuid not null references public.people(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  weight_step numeric(5, 2) not null default 5 check (weight_step > 0), -- what one tap of + adds
  created_at timestamptz not null default now(),
  unique (id, person_id)
);
create index exercises_person_idx on public.exercises (person_id);

-- A workout to pick from, such as Push: the exercises it opens with, in order.
create table public.workout_plans (
  id uuid primary key,
  person_id uuid not null references public.people(id) on delete cascade,
  name text not null check (btrim(name) <> ''),
  exercise_ids uuid[] not null default '{}',
  archived boolean not null default false,
  created_at timestamptz not null default now()
);
create index workout_plans_person_idx on public.workout_plans (person_id);

create table public.workouts (
  id uuid primary key,
  person_id uuid not null references public.people(id) on delete cascade,
  plan_id uuid references public.workout_plans(id) on delete set null,
  name text not null,
  performed_on date not null,
  started_at timestamptz not null,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (id, person_id)
);
create index workouts_person_day_idx on public.workouts (person_id, performed_on desc);
create index workouts_plan_idx on public.workouts (plan_id);
create trigger workouts_touch before update on public.workouts
  for each row execute function private.touch_updated_at();

-- Completed sets only. A set done at one weight is one row; each change of weight within the set adds a row with the next part_no.
create table public.workout_sets (
  workout_id uuid not null,
  person_id uuid not null,
  exercise_id uuid not null,
  exercise_no smallint not null, -- order of the exercise in the workout
  set_no smallint not null,
  part_no smallint not null default 1,
  weight_lb numeric(7, 2) not null check (weight_lb >= 0),
  reps smallint not null check (reps >= 0),
  volume_lb numeric generated always as (weight_lb * reps) stored,
  completed_at timestamptz,
  primary key (workout_id, exercise_id, set_no, part_no),
  -- person_id is part of both keys, so a set can never join one person's workout to another's exercise.
  foreign key (workout_id, person_id) references public.workouts (id, person_id) on delete cascade,
  -- Checked at commit, so deleting a person can remove their exercises and workouts in either order.
  foreign key (exercise_id, person_id) references public.exercises (id, person_id) deferrable initially deferred
);
create index workout_sets_exercise_idx on public.workout_sets (exercise_id, person_id);

do $$
declare t text;
begin
  foreach t in array array['exercises', 'workout_plans', 'workouts', 'workout_sets']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "read %1$s" on public.%1$I for select to authenticated using (private.can_access_person(person_id))', t);
    execute format('create policy "insert %1$s" on public.%1$I for insert to authenticated with check (private.can_access_person(person_id, true))', t);
    execute format('create policy "update %1$s" on public.%1$I for update to authenticated using (private.can_access_person(person_id, true)) with check (private.can_access_person(person_id, true))', t);
    execute format('create policy "delete %1$s" on public.%1$I for delete to authenticated using (private.can_access_person(person_id, true))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- Saves a workout and replaces its sets in one step. It runs as the caller, so the policies above decide who may write.
create function public.save_workout(p_workout jsonb, p_sets jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare w public.workouts := jsonb_populate_record(null::public.workouts, p_workout);
begin
  insert into public.workouts (id, person_id, plan_id, name, performed_on, started_at, finished_at)
  values (w.id, w.person_id, w.plan_id, w.name, w.performed_on, w.started_at, w.finished_at)
  on conflict (id) do update set name = excluded.name, performed_on = excluded.performed_on,
    started_at = excluded.started_at, finished_at = excluded.finished_at;
  delete from public.workout_sets where workout_id = w.id;
  insert into public.workout_sets
    (workout_id, person_id, exercise_id, exercise_no, set_no, part_no, weight_lb, reps, completed_at)
  select w.id, w.person_id, s.exercise_id, s.exercise_no, s.set_no, s.part_no, s.weight_lb, s.reps, s.completed_at
  from jsonb_to_recordset(p_sets) as s(exercise_id uuid, exercise_no smallint, set_no smallint, part_no smallint,
    weight_lb numeric, reps smallint, completed_at timestamptz);
end; $$;
revoke all on function public.save_workout(jsonb, jsonb) from public, anon;
grant execute on function public.save_workout(jsonb, jsonb) to authenticated;
