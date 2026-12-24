# Health Dash

A private family health dashboard: one timeline per person that unifies doctor visits, labs, imaging,
DEXA scans, diagnoses, supplements and routines, plus clean per-biomarker charts with personal targets and notes.

- **App**: React + Vite + TypeScript (`src/`), deployed on Vercel.
- **Backend**: Supabase project `hvuoclgqnfyzgltnrckr` (Postgres with row level security, Auth with optional TOTP, private Storage bucket `documents`).
- **PDF reading**: Supabase Edge Function `extract-document` calls the Claude API. Needs the `ANTHROPIC_API_KEY` function secret.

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
- `interventions` are supplements, medications and routines with start and stop dates.
- `genetic_variants`, `documents` (original files).

Access: household admins see everyone in the household. Other logins see only people shared with them in `person_access`.
