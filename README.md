# JobPilot – AI Job Application Manager

A **local-first** web app for managing your job search end to end: resume, saved jobs,
eligibility-based matching, applications, tailored documents, and a **Job Scout**
(career-intelligence) engine that surfaces new/updated postings and daily
recommendations.

Everything runs on **your machine** — your resume, profile and applications never leave
your computer. AI runs through local **Ollama** (`qwen2.5:3b`); nothing is sent to the
cloud. No application is ever submitted without your explicit, case-by-case approval.

---

## Non-negotiable rules

- **No fabrication.** AI never invents experience, skills, projects, salary, or
  achievements. Tailoring may only reorganize, emphasize, shorten, or reword content
  that already exists in your master resume. Unknown values are returned as `"Unknown"`.
- **Eligibility-first.** (India base) Only postings with explicit evidence that India
  is an allowed work location ever reach `READY_TO_APPLY`. `NOT_ELIGIBLE` jobs are
  blocked; `POSSIBLY_ELIGIBLE` / `UNKNOWN` require your confirmation.
- **No auto-submission.** Every application goes through **L5 user approval**, then a
  permitted official API workflow or an **Assisted Apply** mode where you complete the
  final submit in your browser.
- **No scraping.** Only sources that are **enabled + verified + automatable** are ever
  contacted. No CAPTCHA/MFA/bot-detection bypass; credentials are never stored.
- **Local-only.** Server binds to `127.0.0.1` by default.

---

## Features

| Feature | What it does |
|---|---|
| Resume upload → parse → master resume | PDF/DOCX/TXT parsed via Ollama into a structured master resume |
| Job registry + source management | 28 companies pre-registered; enable/verify/edit each portal. Every source starts **disabled + unverified + manual** for safety |
| Eligibility engine | Deterministic, evidence-based job-location/visa classification; gates the whole workflow |
| Discovery engine | Official Greenhouse board API, official Lever API, generic JSON endpoints — only for enabled + verified + automatable sources |
| Applications workflow | Analyze → match → tailor → prep answers → **you approve** → assisted apply |
| Skill gaps | Aggregate demand across saved/recommended jobs vs your level, with learning paths |
| **Job Scout** | Incremental classification (NEW/EXISTING/UPDATED/CLOSED), deterministic filters, cached AI analysis, per-run analysis budget, daily report, market skill-gap intelligence |
| Tailored resumes | Job-scoped tailored version per application or job |
| Dashboard + SSE | Live stats, scout cards, source health, in-app notifications |

---

## Prerequisites

- **Node.js 18+** and npm
- **Ollama** running locally with the model available:

```bash
ollama pull qwen2.5:3b
ollama serve        # keeps Ollama running in the background
```

---

## Quick start

```bash
# 1. Copy the local config template (no secrets required)
cp .env.example .env

# 2. Install dependencies
npm install

# 3. Generate Prisma client + create the local SQLite database
npm run db:generate
npm run db:push

# 4. Seed the source registry
npm run db:seed

# 5. Run the app
npm run dev
```

Open **http://127.0.0.1:3000**. The database and all uploaded/generated files live in
`./data/` (gitignored).

> **First-use checklist:** upload and parse your resume at `/resume`, then enable +
> verify at least one source in `/settings` (they start disabled by design). Without
> a verified automatable source, discovery and the Scout will report zero sources
> checked — which is intentional.

---

## Job Scout

Run one pass:

```bash
npm run scout                        # all sources
npm run scout high_priority          # preferred-company sources
npm run scout selected <id> <id>…    # explicit sources
```

Or trigger it from the app: the **Run Scout** button on the dashboard or `POST /api/scout`.

Scheduling is **opt-in** — enable it on `/scout` (cadence + max analyses per run).
The CLI is the primary scheduler and is safe to drive from macOS **launchd** or cron:

```bash
# one-shot pass every night at 06:00 (launchd StartInterval)
# or a persistent ticker process:
npm run scout --watch
```

A cross-process run lock (`ScoutSettings`) guarantees concurrent CLI / API runs never
overlap — the second runner simply reports `skipped`.

Scout output: `/scout` (recent runs, opportunities, top skill gaps),
`GET /api/scout/report/latest`.

---

## Testing & QA

```bash
npm run typecheck     # tsc --noEmit
npm run test          # Vitest (unit + offline integration, no network/AI required)
npm run build         # prisma generate && next build
```

**173 tests / 14 files**, including offline tests that prove the Scout never re-analyzes
unchanged jobs (zero Ollama calls on cache hits) and that the per-run analysis budget
caps fresh AI calls.

---

## Project layout

```
app/            Next.js App Router pages + API routes
components/     React UI components (custom + shadcn-style primitives)
services/       business logic (resume, jobs, discovery, scout, workflow, analytics…)
services/scout/ Job Scout: classify, filters, recommendation, report, scheduler
ai/             Ollama client + focused prompt builders (strict JSON, zod-validated)
lib/            shared utilities (llm, config, eligibility, role/location matching, events)
scripts/        CLI runners (e.g. scripts/scout.ts)
prisma/         schema + seed
tests/          Vitest suites
data/           runtime SQLite + uploaded/generated files (gitignored)
```

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for the full design and
**[PROJECT_SUMMARY.md](PROJECT_SUMMARY.md)** for the current state.

---

## Configuration

All configuration is in `.env` (copy of `.env.example`). These are endpoint/model
paths, **not secrets**:

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | `file:../data/jobpilot.db` | SQLite location |
| `OLLAMA_BASE_URL` | `http://127.0.0.1:11434` | Local Ollama |
| `OLLAMA_MODEL` | `qwen2.5:3b` | Local model |
| `HOSTNAME` | `127.0.0.1` | Bind address (localhost only) |

---

## Honest limitations

- Discovery, collect and Scout are fully wired and tested against offline fixtures.
  End-to-end success needs (1) Ollama available, (2) a parsed master resume, and
  (3) ≥1 source enabled + verified with a real automatable endpoint.
- Live external submission follows Assisted Apply (you finish the submit) unless a
  portal provides a permitted official API.
- The in-process scheduler intentionally bypasses Next.js `instrumentation` (see
  ARCHITECTURE.md §11); the supported scheduling path is `npm run scout`.