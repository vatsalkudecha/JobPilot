# JobPilot – AI Job Application Manager

**Path:** `/Users/vatsalkudecha/Vatsal/JobPilot`
**Stack:** Next.js 14 (App Router) + React 18 + TypeScript + Tailwind CSS + shadcn/ui + Prisma ORM + SQLite + Vitest
**Deps:** `next`, `react`, `prisma`/@prisma/client, `zod`, `react-hook-form` + `@hookform/resolvers`, `date-fns`, `lucide-react`, `recharts`, Radix UI primitives (dialog, dropdown, select, tabs, toast, tooltip, progress, switch), `docx`, `mammoth`, `pdf-lib`, `pdf-parse`, `tailwind-merge`, `class-variance-authority`, `clsx`, `dotenv`. Dev: `tsx`, `typescript`, `vitest`.

## What it is
A **local-first** personal job-search/application manager. Resume, profile, and applications stay on your machine. AI runs through **Ollama** (default model `qwen2.5:3b`, base URL `http://127.0.0.1:11434`, configurable via env). No fabrication allowed: AI may only reorganize/emphasize/reword existing resume data; unknown values must be output literally as `"Unknown"`. Never auto-submits applications — L5 user approval is always required; submission uses "Assisted Apply" (user completes final submit in a real browser) unless a portal has a permitted official API.

**Eligibility-first workflow (India base):** only jobs with explicit evidence India is an allowed work location are eligible. `NOT_ELIGIBLE` jobs are blocked from the workflow entirely; `POSSIBLY_ELIGIBLE`/`UNKNOWN` reach `READY_TO_APPLY` only after the user explicitly confirms eligibility. Classification is deterministic (`lib/locationMatch.ts` + `lib/eligibilityMatch.ts`), never inferred from missing evidence.

**Job discovery engine (source-adapter architecture):** a built-in source registry (`config/job-sources.ts`, 28 companies; stored in `Portal`) with safe defaults — every source starts `disabled`, `unverified`, `discoveryMethod=MANUAL`. Only sources that are **enabled AND verified AND automatable** are ever contacted. Adapters exist for the official Greenhouse board API, the official Lever API, and generic JSON API endpoints. Public careers pages and manual sources are never scraped (HTML endpoints report `MANUAL_REQUIRED` instead of being parsed). A **collect** phase turns selected/eligible discovered jobs into candidate Applications (analysis → tailored resume → `REVIEW_REQUIRED`), still gated by the same eligibility + L5 approval rules.

**Job Scout (career intelligence, spec stages A–E implemented):** incremental discovery/classification (NEW / EXISTING / UPDATED / CLOSED — CLOSED only when both the previous and current scans were full listings), deterministic pre-AI filters (eligibility is the only hard veto; preferences never invent rejections), a **survivor pipeline** that reuses the `JobAnalysis.analyzedContentHash` cache (unchanged jobs cost zero Ollama calls) and caps fresh analyses with `ScoutSettings.maxAnalysesPerRun`, and a deterministic no-AI recommendation bander (NOT_ELIGIBLE → NOT_RECOMMENDED; unconfirmed POSSIBLY/UNKNOWN capped at CONSIDER; else score bands). Scheduling is **opt-in**: manual `POST /api/scout`, the CLI `npm run scout` (one-shot pass, ready for macOS launchd / cron; add `--watch` for a persistent ticker), all guarded by one cross-process run lock. Per-run `ScoutReport` snapshots + `/api/scout/report/latest`, market-real skill-gap intelligence (`computeScoutSkillGaps` scoped to recommended jobs), in-app notifications, dashboard scout cards, source-health "New Jobs" column, and job-scoped resume tailoring.

## Key files / architecture
- **`ARCHITECTURE.md`** — canonical design doc (safety rules, DB design, AI services, state machine, security, realtime, build order).
- **`lib/llm.ts`** — typed Ollama client (`chatJSON<T>`), JSON extraction with markdown-fence tolerance, malformed-JSON retry loop, `checkOllama()` health check, baked-in `NO_FABRICATION_SYSTEM` prompt.
- **`lib/config.ts`** — `config.ollamaBaseUrl`, `config.ollamaModel`, `config.dataDir`. Contains **no secrets by policy**.
- **AI services** (`ai/*.ts`): `resumeParser`, `jobDescriptionAnalyzer`, `skillMatcher`, `resumeTailor`, `coverLetterGenerator`, `applicationQuestionAnswerer`, `interviewPrepGenerator`, `skillGapAnalyzer`. Each builds a focused prompt, requests strict JSON, validates against schema.
- **Services** (`services/*.ts`): `resume`, `resume-version`, `jobs`, `application` (+ `application/state.ts` state-machine validator with allowed-transition table), `skills`, `analytics`, `workflow`, `profile`, `notifications`, `data` (export/backup).
- **Discovery engine** (`services/discovery/`): `types.ts` (methods, `AdapterResult` incl. `fullListing`, dispositions), `http.ts` (12s-timeout fetch helpers), `normalize.ts` (`normalizeRawJob`/`toIngestInput`/`parseJobsPayload`), `dedup.ts` (pure content hash; `findDuplicate` delegates to the DB authority `jobs.service.findDuplicateJob`), `adapters/{greenhouse,lever,company-careers}.ts`. Orchestrated by `services/job-discovery.service.ts` (`checkSourceNow`, `runDiscovery`, `runDiscoveryScout`, `mapLimit` concurrency 2, 30s re-check throttle).
- **Job Scout** (`services/scout/`): `classify.ts` (pure NEW/EXISTING/UPDATED/CLOSED + closure-safety rules), `settings.ts` (fixed-id `"scout"` singleton, defaults enabled=false/cadence 1440/mode all/budget 10, `nextRunAt` math, cross-process run lock with 6h TTL), `scanlog.ts` (per-scan full-listing/classified records), `filters.ts` (deterministic pre-AI filter chain with explicit skip reasons), `recommendation.ts` (band + `profileFingerprint` cache key), `service.ts` (`runScout`, `processSurvivors`, `listScoutRuns`, notifications), `report.ts` (`buildScoutReport`, `latestScoutReport`, period label `JOB SCOUT — …`), `scheduler.ts` (opt-in ticker: `runDueScoutIfScheduled` + `startScoutTicker`; kept out of Next.js `instrumentation` because Next 14.2.35 bundles that hook for the edge runtime and node-only imports cannot resolve). Entry points: `scripts/scout.ts` (CLI, one-shot or `--watch`), `app/api/scout/**`.
- **Resume tailoring:** `services/resume-version.service.ts` supports job-scoped tailoring with `applicationId` optional (versions keyed `(applicationId | jobId)`), exposed at `/api/jobs/[id]/tailor`.
- **Source registry** (`config/job-sources.ts`, `services/job-sources.service.ts`): upsert-seeded from `prisma/seed.ts`; health tracking (last checks, `consecutiveFailures` → auto-disable after 3 real failures; `MANUAL_REQUIRED` is not a failure).
- **Collect** (`services/collect.service.ts`): batch `collectJobs(jobIds)` runs the gated pipeline, skips jobs that already have an Application, and `listCollectableJobIds()` = no Application + not analyzed-`NOT_ELIGIBLE` + `closedAt` null (Scout-closed postings are never collected).
- **Eligibility / matching helpers** (`lib/locationMatch.ts`, `lib/eligibilityMatch.ts`, `lib/roleMatch.ts`, `components/eligibility-badge.tsx`): evidence-based classification and role matching used by discovery pre-filter, `/api/jobs` filters, and workflow gating (`guardReadyToApply`).
- **API routes** (`app/api/...`): `resume`, `jobs` (+ `[id]/analyze|tailor`, `collect`), `job-sources` (+ `[id]`, `check`, `check-all`), `applications` (+ `[id]/status|approve|apply|prep|answers`), `dashboard`, `scout`, `scout/settings`, `scout/report/latest`, `skill-gaps`, `profile`, `events` (SSE), `backup`, `export`, `data`, `files/download`, `notifications` (+ `[id]/read`), `health`.
- **Pages** (`app/*.tsx`): `/` dashboard (incl. Job Scout cards + Run Scout), `/applications` + `[id]`, `/jobs`, `/resume`, `/skill-gaps`, `/scout` (runs, settings, opportunities, top gaps), `/settings` (incl. Job Sources management and "New Jobs" health column).
- **`prisma/schema.prisma`** — models: `UserProfile`, `Resume`, `ResumeVersion`, `Job` (+ `firstSeenAt`, `lastSeenAt`, `lastCheckedAt`, `lastClassification`, `closedAt`), `JobSkill`, `JobAnalysis` (+ `analyzedContentHash`), `Skill`, `UserSkill`, `SkillGap` (+ `frequency`, `matchingJobCount`, `missingJobCount`, `important`, `demandCount`, `demandLevel`, `yourLevel`, `whyItMatters`), `Portal` (+ `newJobsLastRun`), `Application`, `ApplicationAnswer`, `ApplicationDocument`, `ApplicationEvent`, `InterviewPrep`, `Notification`, `ScoutSettings`, `ScoutRun`, `ScoutReport`, `JobScoutRecommendation` (`@@unique([jobId, profileFingerprint])`), `SourceScanLog`. SQLite, cuid IDs, job dedup on `(source, sourceJobId)`/`jobUrl`/contentHash.
- **Components** — `shell`, `match`, `status-badge`, `theme-provider`, plus shadcn-style `ui/*` primitives.
- **Types** — `types/domain.ts`, `types/api.ts`.

## App workflow / state machine
`DISCOVERED → ANALYZING → MATCHED → RESUME_READY → REVIEW_REQUIRED → READY_TO_APPLY → APPLYING → APPLIED`, with terminal branches `REJECTED / INTERVIEW / OFFER / WITHDRAWN / SKIPPED`. Each transition writes an `ApplicationEvent` for the timeline. Automation levels L1–L6 per `Portal`; L5 (approval) never skipped.
**Gating:** `guardReadyToApply` (shared by `/status` and `/approve`) throws for `NOT_ELIGIBLE` and demands `eligibilityConfirmed` for `POSSIBLY_ELIGIBLE`/`UNKNOWN`; `runFullAnalysis` immediately SKIPs analyzed jobs classified `NOT_ELIGIBLE`.

## Conventions to respect
- No secrets in code, `.env`, DB, logs, or AI prompts (see `lib/redact.ts`).
- `services/` and `ai/` must not depend on HTTP handlers; API routes are thin adapters.
- Realtime via in-process event bus + SSE (`lib/events.ts`, `app/api/events/route.ts`), see honest caveat in ARCHITECTURE.md §8.
- Tests: Vitest unit/integration incl. no-fabrication rules; scripts: `dev`, `build` (= `prisma generate && next build`), `lint`, `typecheck` (`tsc --noEmit`), `test`.
- Runtime dirs (gitignored): `data/uploads`, `data/resumes`, `data/backups`.

## Current state — what is functional

**Verification:** `npm run typecheck` clean, `npm run test` **173 tests / 14 files passing**, `npm run build` exit 0, `npm run db:seed` idempotent.

| Area | Functional? | Notes |
|---|---|---|
| App scaffold, UI, auth-free local-first core | ✅ | Dashboard, applications, jobs, resume, settings, skill-gaps, scout, SSE realtime |
| Resume upload → parse → master resume | ✅ | Via Ollama; requires AI available |
| Job registry + source management | ✅ | 33 `Portal` rows seeded (28 companies + 5 defaults); settings UI; enable/verify/edit "verify before enable" rule |
| Eligibility engine + workflow gating | ✅ | Deterministic, evidence-only; blocks `NOT_ELIGIBLE` at workflow entry and `READY_TO_APPLY` |
| Discovery engine (adapters + orchestrator) | ✅ implemented, ⚠️ live use requires configuration | Only **enabled + verified + automatable** sources are contacted; by design every source starts disabled/unverified/MANUAL, so real network discovery needs the operator to enable+verify a real source first. Offline behavior fully tested. No scraping; HTML → `MANUAL_REQUIRED` |
| Job Scout (classification / filters / recommendations / report) | ✅ implemented, ⚠️ live use requires configuration | All pure logic offline-tested; run orchestration tests prove cache reuse (zero Ollama for unchanged jobs) and the per-run analysis budget. CLOSED only from two full listings. Scheduling opt-in (manual `POST /api/scout` / CLI one-shot `npm run scout` / `--watch` ticker) with a single run lock |
| Skill-gap market intelligence | ✅ | `computeScoutSkillGaps` scoped to recommended jobs; deterministic by default, LLM enrichment on request; honest disclaimer |
| Collect phase (batch pipeline) | ✅ implemented, ⚠️ needs runtime deps | `POST /api/jobs/collect`; requires Ollama running **and** a parsed master resume (else per-job error "Missing job or master resume"); Scout-closed jobs excluded |
| Full AI workflow to `READY_TO_APPLY` | ✅ implemented, ⚠️ needs `APPLYING`→`APPLIED` to be manual | Analysis, matching, tailored resume, cover letter, application answers, approval (eligibility-gated), assisted-apply handoff |
| Job-scoped resume tailoring | ✅ | `/api/jobs/[id]/tailor`; versions keyed `(applicationId | jobId)` |
| Live external submission (APPLIED) | ⚠️ Design intent only for permitted official APIs | No portal currently enabled/verified; assisted apply (browser) is the real path |
| Event-/progress-driven UX | ✅ | `job.discovery.*`, `job.scout.*`, `job.collected`, `job.collection.*` events on SSE bus |

**Honest caveats:** discovery, scout and collect are fully wired and tested against mocks/offline fixtures — end-to-end success in production depends on (1) Ollama being available, (2) an uploaded parsed master resume for tailoring/analysis, and (3) at least one source being operator-enabled and verified with a real automatable endpoint. Scheduled scout runs are opt-in (enabled = false by default): turn them on in /scout (or run `npm run scout` / `POST /api/scout`) after enabling+verifying sources. No discovered application is ever submitted without the user.

---

## File Tree (source files only; excludes `node_modules/`, `.next/`, `package-lock.json`, `tsconfig.tsbuildinfo`)
```
jobpilot/
├── .env.example
├── .gitignore
├── ARCHITECTURE.md
├── ai/
│   ├── applicationQuestionAnswerer.ts
│   ├── coverLetterGenerator.ts
│   ├── interviewPrepGenerator.ts
│   ├── jobDescriptionAnalyzer.ts
│   ├── resumeParser.ts
│   ├── resumeTailor.ts
│   ├── skillGapAnalyzer.ts
│   └── skillMatcher.ts
├── app/
│   ├── api/
│   │   ├── applications/
│   │   │   ├── route.ts
│   │   │   └── [id]/
│   │   │       ├── answers/route.ts
│   │   │       ├── apply/route.ts
│   │   │       ├── approve/route.ts
│   │   │       ├── prep/route.ts
│   │   │       ├── route.ts
│   │   │       └── status/route.ts
│   │   ├── backup/route.ts
│   │   ├── dashboard/route.ts
│   │   ├── data/route.ts
│   │   ├── events/route.ts
│   │   ├── export/route.ts
│   │   ├── files/download/route.ts
│   │   ├── health/route.ts
│   │   ├── jobs/
│   │   │   ├── route.ts
│   │   │   ├── collect/route.ts
│   │   │   └── [id]/
│   │   │       ├── analyze/route.ts
│   │   │       ├── route.ts
│   │   │       └── tailor/route.ts
│   │   ├── job-sources/
│   │   │   ├── route.ts
│   │   │   ├── check/route.ts
│   │   │   ├── check-all/route.ts
│   │   │   └── [id]/route.ts
│   │   ├── notifications/
│   │   │   ├── route.ts
│   │   │   └── [id]/read/route.ts
│   │   ├── profile/route.ts
│   │   ├── resume/route.ts
│   │   ├── scout/
│   │   │   ├── report/latest/route.ts
│   │   │   ├── route.ts
│   │   │   └── settings/route.ts
│   │   └── skill-gaps/route.ts
│   ├── applications/
│   │   ├── page.tsx
│   │   └── [id]/page.tsx
│   ├── globals.css
│   ├── jobs/page.tsx
│   ├── layout.tsx
│   ├── page.tsx
│   ├── resume/page.tsx
│   ├── scout/page.tsx
│   ├── settings/page.tsx
│   └── skill-gaps/page.tsx
├── components/
│   ├── eligibility-badge.tsx
│   ├── match.tsx
│   ├── shell.tsx
│   ├── status-badge.tsx
│   ├── theme-provider.tsx
│   └── ui/
│       ├── badge.tsx
│       ├── button.tsx
│       ├── card.tsx
│       ├── dialog.tsx
│       ├── input.tsx
│       ├── label.tsx
│       ├── progress.tsx
│       ├── select.tsx
│       ├── switch.tsx
│       ├── table.tsx
│       ├── tabs.tsx
│       ├── textarea.tsx
│       └── toast.tsx
├── config/
│   └── job-sources.ts
├── data/
│   └── jobpilot.db
├── database/
│   └── client.ts
├── README.md
├── lib/
│   ├── api.ts
│   ├── config.ts
│   ├── eligibilityMatch.ts
│   ├── events.ts
│   ├── fileUtils.ts
│   ├── llm.ts
│   ├── locationMatch.ts
│   ├── pdf.ts
│   ├── redact.ts
│   ├── resumeRender.ts
│   ├── roleMatch.ts
│   ├── useApi.ts
│   ├── useLiveEvents.ts
│   └── utils.ts
├── next-env.d.ts
├── next.config.js
├── package.json
├── postcss.config.js
├── prisma/
│   ├── schema.prisma
│   └── seed.ts
├── scripts/
│   └── scout.ts
├── services/
│   ├── analytics.service.ts
│   ├── application.service.ts
│   ├── application/
│   │   └── state.ts
│   ├── collect.service.ts
│   ├── data.service.ts
│   ├── discovery/
│   │   ├── adapters/
│   │   │   ├── company-careers.ts
│   │   │   ├── greenhouse.ts
│   │   │   └── lever.ts
│   │   ├── dedup.ts
│   │   ├── http.ts
│   │   ├── index.ts
│   │   ├── normalize.ts
│   │   └── types.ts
│   ├── job-discovery.service.ts
│   ├── job-sources.service.ts
│   ├── jobs.service.ts
│   ├── notifications.service.ts
│   ├── profile.service.ts
│   ├── resume-version.service.ts
│   ├── resume.service.ts
│   ├── scout/
│   │   ├── classify.ts
│   │   ├── filters.ts
│   │   ├── recommendation.ts
│   │   ├── report.ts
│   │   ├── scanlog.ts
│   │   ├── scheduler.ts
│   │   ├── service.ts
│   │   └── settings.ts
│   ├── skills.service.ts
│   └── workflow.service.ts
├── tailwind.config.js
├── tests/
│   ├── collect.test.ts
│   ├── discovery.test.ts
│   ├── eligibilityMatch.test.ts
│   ├── http.test.ts
│   ├── jobSources.test.ts
│   ├── jobs.test.ts
│   ├── locationMatch.test.ts
│   ├── roleMatch.test.ts
│   ├── scoutClassify.test.ts
│   ├── scoutFilters.test.ts
│   ├── scoutRecommendation.test.ts
│   ├── scoutReport.test.ts
│   ├── scoutService.test.ts
│   └── scoutSkillGaps.test.ts
├── tsconfig.json
├── types/
│   ├── api.ts
│   └── domain.ts
└── vitest.config.ts
```