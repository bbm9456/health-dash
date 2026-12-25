# Health Dash

A private family health dashboard: one timeline per person that unifies doctor visits, labs, imaging,
DEXA scans, diagnoses, supplements and routines, plus clean per-biomarker charts with personal targets and notes.

- **App**: React + Vite + TypeScript (`src/`), deployed on Vercel.
- **Backend**: Supabase project `hvuoclgqnfyzgltnrckr` (Postgres with row level security, Auth with optional TOTP, private Storage bucket `documents`).
- **PDF reading**: Supabase Edge Function `extract-document` calls the Claude API. Needs the `ANTHROPIC_API_KEY` function secret.
- **AI access**: Supabase Edge Function `health-mcp`, a read-only MCP server (see below).

The homepage (`/`) shows one tile per health area. `src/lib/areas.ts` defines which markers belong to each area, how a
tile picks the marker to lead with, and when a test counts as overdue.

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
- `interventions` are supplements, medications and routines with start and stop dates. For supplements and medications,
  each row is one period at one dose and points at an `intervention_catalog` item (the person's pick list). A dose change
  (`change_dose`) closes one period and opens the next on the same day.
- `genetic_variants`, `documents` (original files).

Access: household admins see everyone in the household. Other logins see only people shared with them in `person_access`.

## AI access

AI tools read the data through `https://hvuoclgqnfyzgltnrckr.supabase.co/functions/v1/health-mcp`, sending a key made on the
app's AI access page (`/ai`) as `Authorization: Bearer <key>` or `x-api-key`. The same page revokes keys, shows what each key
has read, marks items sensitive, and downloads the health summary as Markdown or JSON.

- The function connects as the `ai_reader` database login, which can only select. The row level security policies in migration
  `0006_ai_access.sql` decide what a key sees: which people, which areas, and whether items in `sensitive_items` are included.
- Its only write is one `ai_access_log` line per tool call (never the key or the answer), and the key's last use. If that
  fails, no answer is sent.
- `ai_clients` holds a SHA-256 hash of each key, never the key. Keys expire (180 days by default) and allow 120 calls a minute.
- `src/lib/health.ts` builds the answers for both the function and the app's download, and takes statuses from `series.ts`, so
  they match the Biomarkers page. Deploy the function again after changing `health.ts`, `series.ts` or `match.ts`:
  `supabase functions deploy health-mcp --no-verify-jwt` (it checks its own keys, not Supabase logins).
