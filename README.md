# Health Dash

A private family health dashboard: one timeline per person that unifies doctor visits, labs, imaging,
DEXA scans, diagnoses, supplements and routines, plus clean per-biomarker charts with personal targets and notes.

- **App**: React + Vite + TypeScript (`src/`), deployed on Vercel.
- **Backend**: Supabase project `hvuoclgqnfyzgltnrckr` (Postgres with row level security, Auth with optional TOTP, private Storage bucket `documents`).
- **PDF reading**: Supabase Edge Function `extract-document` calls the Claude API. Needs the `ANTHROPIC_API_KEY` function secret.
- **AI access**: Supabase Edge Function `health-mcp`, a read-only MCP server (see below).

The homepage (`/`) shows one tile per health area. `src/lib/areas.ts` defines which markers belong to each area, how a
tile picks the marker to lead with, and when a test counts as overdue.

A group page (`/biomarkers/groups/:key`) stacks related markers on one date axis, with a table by blood draw. The ready-made
groups are in `src/lib/markerGroups.ts`; a person's own groups are rows in `marker_groups`. Free testosterone gets one chart
per lab there, because Quest and LabCorp report it on very different scales.

## Run locally

```
cp .env.example .env
npm install
npm run dev
```

## Data model (see `supabase/migrations/`)

- `households`, `household_members` (admin or member), `people`, `person_access` (viewer or editor per person).
- `events` is the unified timeline (visit, lab draw, imaging, DEXA, procedure, diagnosis...) linked to `practitioners` and `facilities`.
- `measurements` hold every numeric result. Each keeps the lab's own name, unit and reference range, and links to a canonical
  `biomarkers` row through `biomarker_aliases` (Labcorp/Quest names) with `unit_conversions` into one canonical unit.
- `targets` are personal goal ranges per person and biomarker, with history. `notes` attach to a result, a biomarker series or an event.
- `dexa_regions` hold each DEXA scan's fat, lean, bone and density per body region, hanging off the scan's `events` row.
- `interventions` are supplements, medications, peptides and routines with start and stop dates. For all but routines,
  each row is one period at one dose and points at an `intervention_catalog` item (the person's pick list). A dose change
  (`change_dose`) closes one period and opens the next on the same day.
- `interventions.formula` is a copy of the ingredients as confirmed against the bottle, kept on each period so history doesn't change when
  a brand does (`src/lib/formula.ts`). `units_per_day` is how many are taken a day. The search (`src/lib/dsld.ts`) goes from the browser
  straight to the NIH Dietary Supplement Label Database, which needs no key; only the search words are sent. The Supplements page adds up
  each nutrient across what is taken now.
- Photos of a Supplement Facts panel are read by the Vercel function `api/read-label.ts` through OpenRouter and are not kept.
  `api/find-label.ts` finds and reads the product's page on its maker's website the same way; only the product and ingredient names are
  sent. Both need `OPENROUTER_API_KEY` in the Vercel project's environment variables. `OPENROUTER_MODEL` is optional and must name a model
  that accepts images, structured outputs and tools. `npm run dev` doesn't serve these functions; use `vercel dev`.
- A newly read label is compared with the saved one (`compareLabels`). Updating it goes through `change_dose`, so the old label stays on
  the period before the chosen date.
- `review_items` hold the answers and open questions behind the Needs input page (`/needs-input`). Missing stop dates, missing doses
  and events with `details.date_approximate` are found from the records themselves (`src/lib/review.ts`). An import adds a row for
  anything else a person has to settle. `answer_review` corrects the record and keeps the earlier values in one step, and `undo_review`
  puts them back.
- `genetic_variants`, `documents` (original files).

The Doctors page (`/providers`) lists only the doctors and facilities linked to the selected person's own records. Admins can also pick
Everyone, which includes ones not linked to any visit. The rows themselves are shared by the household.

Access: household admins see everyone in the household. Other logins see only people shared with them in `person_access`.

## Gym app

`/gym` (`src/pages/Gym.tsx`) logs strength workouts on a phone. It is its own Home Screen app with its own manifest, and it
loads without the rest of the record.

- `exercises`, `workout_plans`, `workouts` and `workout_sets` (migration `0015_workouts.sql`) hold the data. Only completed sets are
  stored. A weight change within a set adds a row with the next `part_no`. `volume_lb` is weight times reps.
- Targets run by the week, Monday to Sunday, for each lift and for all lifts together. The target is the last full week's total: the
  last week that matched or beat its own target, so a light week doesn't lower it (`weekGoal` in `src/lib/gym.ts`).
  The pointer under the weekly bar is last week's volume up to the same weekday (`lastWeekByNow`).
- Finish logs the workout on the day and time it is tapped (`finished` in `src/lib/gym.ts`). One left open and finished on a later
  day is logged at its last set instead.
- The timeline shows completed workouts (`src/lib/workouts.ts`): a bar per week for total volume, and a list entry per week, or per
  workout under the Workouts filter. One never finished shows from the next day, at its last set.
- `src/lib/gymStore.ts` keeps everything on the phone first and sends it when there is a signal. `save_workout` replaces a
  workout's sets in one step, so sending twice is safe.
- `public/gym-sw.js` lets the page open with no signal, typeface included. Its scope is `/gym` only.
- It is always red on black, whatever the Health Dash theme. The colours are set at the top of `src/pages/gym.css`.
- `ai_reader` keys can't read workouts.

## AI access

AI tools read the data through `https://hvuoclgqnfyzgltnrckr.supabase.co/functions/v1/health-mcp`, sending a key made on the
app's AI access page (`/ai`) as `Authorization: Bearer <key>` or `x-api-key`. The same page revokes keys, shows what each key
has read, marks items sensitive, and downloads the health summary as Markdown or JSON.

- The function connects as the `ai_reader` database login, which can only select. The row level security policies in migration
  `0006_ai_access.sql` (and `0014_ai_wearables.sql` for wearables) decide what a key sees: which people, which areas, and whether items in `sensitive_items` are included.
- Its only write is one `ai_access_log` line per tool call (never the key or the answer), and the key's last use. If that
  fails, no answer is sent.
- `ai_clients` holds a SHA-256 hash of each key, never the key. Keys expire (180 days by default) and allow 120 calls a minute.
- `src/lib/health.ts` builds the answers for both the function and the app's download, and takes statuses from `series.ts`, so
  they match the Biomarkers page. Deploy the function again after changing `health.ts`, `series.ts` or `match.ts`:
  `supabase functions deploy health-mcp --no-verify-jwt` (it checks its own keys, not Supabase logins).

## Oura Ring wearables (Phase 1)

Oura data lives in its own daily-data layer (`oura_connections`, `wearable_records`, `wearable_daily`) plus server-only
tables in the `private` schema (`private.oura_tokens`, `private.oura_oauth_states`, `private.oura_events`,
`private.oura_webhook_subscriptions`). Wearable data is kept out of `measurements`. AI keys that have the
`wearables` area can read `wearable_daily` through the `get_wearable_readings` tool; the other Oura tables stay closed to them.

### Oura Developer Portal URLs
- **Redirect URIs**: `https://health-dash-azure.vercel.app/oura/callback` (and `http://localhost:5173/oura/callback` for local dev)
- **Privacy Policy URL**: `https://health-dash-azure.vercel.app/privacy`
- **Webhook Callback URL**: `https://hvuoclgqnfyzgltnrckr.supabase.co/functions/v1/oura-webhook`

### Supabase setup & deploy
1. Apply migration `supabase/migrations/0010_oura_wearables.sql` to project `hvuoclgqnfyzgltnrckr`.
2. Set Edge Function secrets:
   - `OURA_CLIENT_ID`
   - `OURA_CLIENT_SECRET`
   - `OURA_TOKEN_ENCRYPTION_KEY` (32+ random chars for AES-256-GCM token encryption at rest)
   - `OURA_WEBHOOK_VERIFICATION_TOKEN` (random string for Oura webhook verification)
   - `OURA_CRON_SECRET` (random bearer secret for the daily safety-net sync)
3. Deploy the three Edge Functions:
   ```
   supabase functions deploy oura-connect
   supabase functions deploy oura-webhook --no-verify-jwt
   supabase functions deploy oura-daily-sync --no-verify-jwt
   ```
4. In Settings (as a household admin), click **Register webhooks** once to create all 48 app-level Oura subscriptions.
5. Schedule `oura-daily-sync` once a day (via Supabase `pg_cron` + `pg_net` calling `POST https://hvuoclgqnfyzgltnrckr.supabase.co/functions/v1/oura-daily-sync` with `Authorization: Bearer <OURA_CRON_SECRET>`).
