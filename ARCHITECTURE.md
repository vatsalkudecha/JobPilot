# JobPilot – AI Job Application Manager

A **local-first** web application for managing a personal job-search and application
workflow. Everything runs on your machine. Your resume, profile, and applications
never leave your computer unless you explicitly choose to submit an application to a
legitimate employer through a permitted, authorized workflow.

---

## 0. Non-Negotiable Rules (Safety & Truthfulness)

These are enforced by design, not by convention:

- **No fabrication.** The AI services are instructed (and the tests assert) that the
  model must never invent experience, skills, projects, certifications, employment,
  education, salary, achievements, or metrics. Tailoring may only **reorganize,
  emphasize, shorten, or reword** information that already exists in the master resume.
- **No secrets in code or DB.** No passwords, cookies, session tokens, OTPs, or
  authentication headers are ever stored in source, `.env` (committed), the database,
  logs, or AI prompts. If a genuine credential is required for an authorized
  integration, it is held in a dedicated encrypted store with a local decrypt key
  (never in AI context). In practice, credentials are avoided entirely.
- **No bypassing security.** We never defeat CAPTCHA, MFA, bot detection, rate limits,
  or access controls. We never scrape portals that prohibit automated access.
- **Explicit approval only.** The system **never** silently submits an application.
  Every submission requires explicit user approval and goes through either a permitted
  API workflow or an "Assisted Apply" mode where the user completes the final submit.
- **Unknown ≠ guessing.** If information cannot be determined, the system returns
  `Unknown` rather than fabricating a value.

---

## 1. System Architecture

```
┌──────────────────────────────────────────────────────────────┐
│  Browser (Responsive UI)                                     │
│  Dashboard · Applications · Jobs · Resume · Skill Gaps       │
│  Interview Prep · Settings   (dark/light, mobile, realtime)   │
└───────────────┬──────────────────────────────────────────────┘
                │ HTTP (Next.js API routes) + SSE (real-time)
┌───────────────▼──────────────────────────────────────────────┐
│  Next.js App (App Router, React, TypeScript, Tailwind)        │
│                                                               │
│  API Routes        UI Server Components + Client Views        │
│  - /api/resume/*        - /, /applications, /jobs             │
│  - /api/jobs/*          - /resume, /skill-gaps, /settings     │
│  - /api/applications/*  - /interview-prep/[id]                │
│  - /api/ai/*            - /applications/[id] (detail)         │
│  - /api/dashboard/*                                          │
└──────┬───────────────────────────────┬────────────────────────┘
       │ Prisma Client                  │ AI Service Layer
┌──────▼─────────┐          ┌──────────▼───────────────────────┐
│ SQLite (local) │          │ AI Services (in-process, TS)     │
│ via Prisma ORM │          │ resumeParser()                   │
└────────────────┘          │ jobDescriptionAnalyzer()         │
                            │ skillMatcher()                   │
                            │ resumeTailor()                   │
                            │ coverLetterGenerator()           │
                            │ applicationQuestionAnswerer()    │
                            │ interviewPrepGenerator()         │
                            │ skillGapAnalyzer()               │
                            └──────────┬───────────────────────┘
                                       │ HTTP (localhost:11434)
                            ┌──────────▼───────────────────────┐
                             │ Ollama (qwen2.5:3b, configurable)│
                            └──────────────────────────────────┘

  File storage (local, outside git):
    /data/uploads        - original uploaded files (PDF/DOCX/TXT)
    /data/resumes        - generated resume versions (PDF/DOCX/TXT)
    /data/backups        - database backups
```

**Layering principle.** `services/` and `ai/` never depend on HTTP handlers. API routes
are thin adapters that validate input, call services, and return responses. This keeps
business logic testable in isolation.

---

## 2. Tech Stack

| Layer      | Choice                                                        |
|------------|---------------------------------------------------------------|
| Framework  | Next.js 14 (App Router)                                        |
| Frontend   | React + TypeScript + Tailwind CSS + shadcn/ui                  |
| Backend    | Next.js API Routes (TypeScript)                                |
| Database   | SQLite (local-first) via Prisma ORM                            |
| AI         | Ollama (default `qwen2.5:3b`, configurable via env)            |
| Files      | PDF (pdf-lib / pdf-parse), DOCX (docx + mammoth), TXT          |
| Realtime   | Server-Sent Events (SSE) — simple, unidirectional, reliable    |
| Tests      | Vitest (unit) + Playwright (E2E where feasible)                |
| Auth       | Local single-user, PIN/session-based (no network auth)         |

---

## 3. Database Design

SQLite + Prisma. All models below; relations and indexes defined in
`/prisma/schema.prisma`.

```
UserProfile        personal info, targets, preferences, form-answer map
Resume             the immutable MASTER resume (parsed + stored files)
ResumeVersion      a snapshot of the resume for a specific application
Job                normalized job posting
JobSkill           skills extracted/analyzed from a job (required/preferred/etc.)
JobAnalysis        AI analysis: summary, responsibilities, keywords, ATS keywords
Skill              normalized skill taxonomy
UserSkill          your proficiency for a skill (from resume parse + self-report)
SkillGap           aggregate demand vs your level across saved jobs
Application        one application workflow instance
ApplicationAnswer  field/question answers proposed by AI, awaiting approval
ApplicationDocument  submitted resume/cover letter snapshots per application
ApplicationEvent   timeline of status transitions
InterviewPrep      stored interview prep for an application
Portal             metadata about a source portal + its automation level
Notification       user notification with preferences
```

Key relations:

```
Resume 1───* ResumeVersion *───1 Application 1───* ApplicationAnswer
                                      │
                                      ├──1 Job
                                      ├──* ApplicationDocument
                                      └──* ApplicationEvent
Job 1───* JobSkill
Job 1───1 JobAnalysis   (optional until analyzed)
Skill 1───1 UserSkill
SkillGap is derived (queried) and optionally cached
UserProfile 1──1 Resume  (the master resume reference)
```

**Deduplication.** Jobs are deduped on `(source, sourceJobId)`, `jobUrl` (canonical),
and a similarity key of `(company, role, location)`.

---

## 4. AI Architecture

**Provider abstraction.** A single client (`ai/ollama.ts`) talks to Ollama. Settings
come from environment/config:

```
OLLAMA_BASE_URL   (default http://127.0.0.1:11434)
OLLAMA_MODEL      (default qwen2.5:3b)
```

No provider or model is hardcoded in business logic. Each AI service:

1. Builds a focused prompt (no giant all-purpose prompt).
2. Requests **strict JSON** output.
3. Validates output against a **JSON schema** (`lib/ai/llm.ts` / `zod` schemas).
4. Retries with backoff on malformed JSON.
5. Returns typed results; surfaces errors to the caller.

**Services:**

| Service | Purpose | Output |
|---------|---------|--------|
| `resumeParser` | Parse uploaded resume into structured data | `ParsedResume` |
| `jobDescriptionAnalyzer` | Extract skills/requirements/summary from JD | `JobAnalysis` |
| `skillMatcher` | Compare master resume vs JD | `MatchResult` |
| `resumeTailor` | Produce tailored resume + change log | `TailoredResume` |
| `coverLetterGenerator` | Draft truthful cover letter | `CoverLetter` |
| `applicationQuestionAnswerer` | Answer form/custom questions | `Answer[]` |
| `interviewPrepGenerator` | Build interview prep pack | `InterviewPrep` |
| `skillGapAnalyzer` | Aggregate demand vs your level | `SkillGap[]` |

**Truthfulness enforcement:** prompts include explicit no-fabrication instructions;
each service's JSON schema only allows fields derivable from provided inputs; the
matching engine and no-fabrication rules have dedicated unit tests. Where the model
lacks evidence it must emit `Unknown`.

---

## 5. Application Workflow (State Machine)

Statuses (stored on `Application.status`):

```
DISCOVERED → ANALYZING → MATCHED → RESUME_READY → REVIEW_REQUIRED
→ READY_TO_APPLY → APPLYING → APPLIED
                  ↘ REJECTED / INTERVIEW / OFFER / WITHDRAWN / SKIPPED
```

Transitions are validated centrally in `services/application/state.ts` with an
allowed-transition table (tested). Each transition writes an `ApplicationEvent`
timestamped for the timeline.

The **automation level** (L1–L6) governs how far the system proceeds without the user:

- **L1 Job collection** – can be automated where permitted.
- **L2 JD analysis** – automated.
- **L3 Resume tailoring** – automated (LLM + validation), flagged for review.
- **L4 Application preparation** – automated field mapping, **all flagged**.
- **L5 User approval** – **required, never skipped.**
- **L6 Submission** – only via permitted/authorized mechanisms; otherwise "Assisted Apply".

---

## 6. Security Model

- **Local-first:** server binds to 127.0.0.1. All private data stays local.
- **Single user:** optional local PIN gate (salted hash stored locally) to unlock the
  app. PIN is never in AI context, never logged.
- **No secrets:** no passwords/cookies/tokens in DB, `.env` (committed), source, logs,
  or prompts.
- **Redacted logging:** a redaction helper strips sensitive patterns before any log.
- **File safety:** uploads are scanned for size/type; generated files only contain data
  from user-approved sources.
- **Backups/export:** export all data as JSON, backup/restore SQLite DB, "delete all
  data" from Settings (with confirmation).

---

## 7. Browser Automation Strategy

Reuse the locally installed **Playwright** only where permitted.

- **Level: Full automation** – used solely where the target portal explicitly supports
  it (official API/OAuth, or clear automated submission capability). Never bypass
  CAPTCHA/MFA/bot detection.
- **Level: Assisted Apply** – **the default.** The system prepares every field,
  opens the job page in a real browser, pre-fills what it safely can, and lets the
  user sign in, review, and click **Submit**. The app does not observe or store
  credentials/session tokens.
- **Level: Manual** – for portals that prohibit automation, we simply open the page
  and show the prepared application data for the user to enter manually.

A per-`Portal` record stores its automation level so each workflow is applied safely.

---

## 8. Real-Time Architecture

- **Server-Sent Events (SSE).** The dashboard subscribes to
  `/api/events` and updates live.
- Services emit domain events (`application.updated`, `job.analyzed`,
  `resume.ready`, `notification.created`) through a small in-process event bus.
- The SSE endpoint relays events to connected clients. Because SQLite is single-writer
  and we have one process, an in-memory pub/sub is sufficient and dependency-free.

> Note: OpenCode (build-time) writes to the DB directly. Since that runs in the same
> process as the dev server, SSE will still surface the change. For writes originating
> outside the server process, the SSE stream may not auto-notify; a manual refresh
> remains a fallback. This is documented here honestly.

---

## 9. Folder Structure

```
/app                  Next.js App Router pages + API routes
/components           React components (UI + feature)
/lib                  shared utilities (validation, files, logging, redact, events)
/services             business logic (resume, jobs, application, skill, export)
/ai                   AI/LLM provider client + per-service prompt builders
/llm                  JSON-schema + zod validation helpers
/database             Prisma client singleton, seed, migrations notes
/prisma               schema.prisma + migrations
/types                shared TypeScript types
/utils                small helpers
/tests                Vitest unit + integration + no-fabrication tests
/data/uploads         runtime uploaded raw files (gitignored)
/data/resumes         runtime generated resume files (gitignored)
/data/backups         runtime DB backups (gitignored)
```

---

## 10. Build Order (this implementation)

1. ARCHITECTURE.md (this file)
2. Scaffold Next.js + TS + Tailwind, install deps
3. Prisma schema + migrate + seed
4. AI client + JSON schema helpers
5. Resume parser + upload + versioning
6. Job ingestion + dedup
7. JD analysis + skill matching
8. Resume tailoring + change log + PDF/DOCX export
9. Cover letter
10. Application workflow/state machine + assisted apply
11. Dashboard + analytics + SSE
12. Detail pages, skill gaps, interview prep, settings
13. Tests
14. Build, run, fix

---

## 11. Job Scout (Career Intelligence Engine)

A local-first, AI-budgeted job discovery + recommendation + daily-report engine. It
finds new/updated/closed postings across the enabled+verified+automatable sources,
runs deterministic filters BEFORE any AI work, then spends a finite per-run Ollama
budget analyzing only the survivors. Scheduling is strictly **opt-in** (default off).

### Discovery & classification (`services/scout/classify.ts`, `job-discovery.service.ts`)

- Per source scan: `NEW` (no prior content hash), `EXISTING` (same hash), `UPDATED`
  (hash changed), `CLOSED` (tracked job absent from a **complete** listing).
- `CLOSED` requires BOTH the previous and the current scan to have been full listings
  (`SourceScanLog.fullListing`). Incomplete listings (timeout, MANUAL_REQUIRED,
  pagination-limited, non-full-board adapters) can never close jobs.
- Full-listing capability is explicit per adapter: Greenhouse + Lever board APIs set
  `AdapterResult.fullListing = true`; generic OFFICIAL_API and company-careers do not.
- Source safety matches discovery (§ `config/job-sources.ts`): only
  enabled **and** verified **and** automatable sources are ever contacted; manual /
  public-page sources are never fetched; `MANUAL_REQUIRED` is not a failure.

### Deterministic pre-AI filters (`services/scout/filters.ts`)

Run before any Ollama call. Only eligibility carries hard vetoes; everything else is a
preference that never invents rejection: absent preferences filter nothing and jobs
with missing signal pass. Order: excluded company (hard veto via normalized substring)
→ target-role match (semantic, `lib/roleMatch.ts`) → location → work mode → salary →
closed. Skipped-job reasons are surfaced to the UI and tests.

### Survivor pipeline & AI budget (`services/scout/service.ts` → `runScout`)

1. deterministic filters → 2. exclude settled Applications (status in
   READY_TO_APPLY..SKIPPED) → 3. **analysis cache** (`JobAnalysis.analyzedContentHash`
   = hash of jd+role+company+location+workMode): identical input is never re-analyzed,
   so unchanged jobs cost zero Ollama calls → 4. fresh `analyzeJob` only while
   `ScoutSettings.maxAnalysesPerRun` budget remains (`overBudget` counts the rest) →
   5. deterministic recommendation persisted per `(jobId, profileFingerprint)`.

### Recommendation engine (`services/scout/recommendation.ts`) — no AI

Bands from stored match score + eligibility: `NOT_ELIGIBLE` → NOT_RECOMMENDED (hard
veto); unconfirmed `POSSIBLY_ELIGIBLE`/`UNKNOWN` → CONSIDER cap; else ≥75 →
STRONGLY_RECOMMENDED, ≥60 → RECOMMENDED, <45 → NOT_RECOMMENDED, otherwise CONSIDER. A
user confirmation lifts POSSIBLY/UNKNOWN. Narrative fields (strengths/concerns/why)
are generated deterministically from evidence; AI narration is only added at report
time (optional `withLlm`). Fails closed without a master resume.

### Scheduled runs — opt-in layers, one lock

- Manual: `POST /api/scout` · CLI one-shot: `npm run scout` (`scripts/scout.ts`) ·
  Persistent ticker: `npm run scout --watch` or the `services/scout/scheduler.ts`
  module (`runDueScoutIfScheduled` / `startScoutTicker`, 60s interval). The CLI is
  the primary scheduling mechanism and is safe to drive from macOS launchd or cron.
- Why there is **no** Next.js `instrumentation.ts` hook: Next 14.2.35 bundles
  `instrumentation` for the edge runtime too, where the scout graph's node builtins
  (crypto/fs/path) cannot resolve, and a `webpackIgnore`ed dynamic import is never
  emitted server-side (`ERR_MODULE_NOT_FOUND`). The ticker therefore lives in a
  plain node-only module invoked by the CLI.
- Cross-process run lock `ScoutSettings.runLockId/runLockAt` (6h TTL) guarantees one
  runner at a time; a second runner returns `skipped`.
- Schedule bookkeeping: `lastRunAt` stamped, `nextRunAt = lastRun + cadence` only while
  enabled (next.js default: disabled, no scheduling).

### Reports & skill-gap market intelligence

- `buildScoutReport(runId)` persists a stable per-run snapshot
  (`ScoutReport.opportunitiesJson`/`topGapsJson`) sorted by band then score, excluding
  NOT_RECOMMENDED. `/api/scout/report/latest` reads the newest row.
- `computeScoutSkillGaps(useLlm)` aggregates REQUIRED/PREFERRED/PRESENT skills across
  recommended jobs only: `frequency` = share of relevant jobs, `matchingJobCount`,
  `missingJobCount` (REQUIRED where the user is Missing/Weak), `important` = missing
  ≥20% of relevant jobs OR frequency ≥0.5. Deterministic when `false`, LLM-enriched
  when `true`. Honest framing: learning a skill does not guarantee employment.
- Notifications: new jobs found → IMPORTANT when top-2-band recommendations exist
  (else INFO); otherwise INFO when the matrix refreshed.

### UI / API surface

`app/scout/page.tsx` (recent runs, settings controls incl. cadence/mode/disabled-toggle,
best-opportunity cards, per-job missing/concerns, top skill gaps) · dashboard Job Scout
cards + "Run Scout" (`app/page.tsx`) · source-health "New Jobs" column
(`app/settings/page.tsx`) · `services/analytics.service.ts` ScoutMetrics · job-scoped
resume tailoring (`resume-version.service.ts` + `/api/jobs/[id]/tailor`).

### Offline guarantees

`collect.service.listCollectableJobIds()` additionally requires `closedAt` null, so a
posting the Scout classified CLOSED is never collected into Applications. All scout
pure logic (classify/filters/recommendation) is unit-tested offline; run orchestration,
reporting and skill-gap aggregation are tested against mocked prisma with explicit
assertions that cached jobs never reach Ollama and the budget caps fresh calls.
