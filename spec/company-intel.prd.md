# PRD: Company Intel — Listing Identity, Hiring Stats & People Graph

## 1. Product overview

### 1.1 Document title and version

- PRD: Company Intel — Listing Identity, Hiring Stats & People Graph
- Version: 0.4 (owner-scoped privacy; coordinated with open fork/upstream work, see §8.6)
- Date: 2026-12-08
- Tracking: [Epic #69](https://github.com/tamaygz/job-ops/issues/69) (phases #70–#75, tasks #76–#113)
- Builds on: [Investigator PRD](./iinvestigator.prd.md), [Investigator design spec](./spec-design-investigator-feature.md)

### 1.2 Product summary

JobOps already discovers jobs from 15+ extractors, tracks applications and inbox replies, and has an Investigator feature that keeps one company dossier per employer. These pieces are not connected. At import, `deduplicateJobsByTitleAndEmployer` drops fuzzy duplicates, so the app forgets that a role was cross-posted or reposted. Nothing records when a listing disappears. Recruiters, hiring managers and interviewers the user meets during the search stay scattered across job descriptions, emails and notes.

Company Intel turns every listing the app sees into an **observation** of a long-lived **position** at a **company**. It links the same role across platforms and over time (cross-posts, reposts, refreshes, edits, relists). It detects when listings close. From this history it computes hiring stats per company and per position: median days open, repost rate, evergreen roles, hiring velocity, salary and title drift, and ghost-job risk. Public listing facts are pooled across all owners on the instance, so stats are useful even for companies a given user rarely sees.

Every person the user meets during the search is captured into the company's people profile: from job descriptions, inbox senders, interviews and notes, LinkedIn "posted by" and resharers, and the LinkedIn company page. Each person is linked to the jobs and interactions where they appeared. People data is always private to its owner (see the definition of "owner" in §3.3).

### 1.3 Executive summary

- **Problem statement**: Job seekers can't tell whether a listing is new, a repost, a cross-post of something they already applied to, or a stale "ghost" job. They also lose track of the people they met at each company. Industry estimates put ghost or stale postings at 18–22% of posts per quarter (Greenhouse). 36% of US Indeed listings had been up for 30+ days (Kickresume, n=96,902).
- **Proposed solution**: Keep an instance-wide listing ledger with entity resolution into positions. Track closures with passive and scheduled rechecks. Compute company and position stats, and build an owner-private people graph tied to Investigator dossiers.
- **Success criteria**:
  - Duplicate-pair linking reaches precision ≥ 95% and recall ≥ 85% on a labeled set of ≥ 500 listing pairs.
  - ≥ 95% of imported jobs are linked to a company and a position within 60 s of import.
  - For listings that close, the detected close date is within 7 days of the true removal date for ≥ 80% of listings, verified against a labeled sample of ATS-hosted listings.
  - The number of applications a user submits to a position they already applied to (same cluster) drops to 0 when the warning is shown.
  - Automatically captured people reach ≥ 90% precision on correct company + role type, on a manually reviewed sample of ≥ 200.

## 2. Goals

### 2.1 Business goals

- Make JobOps the place where a job search's company knowledge builds up over time. Target: ≥ 40% of weekly active users open a company page at least once a week, 8 weeks after launch.
- Pooled hiring stats give hosted JobOps a moat that grows with each user and that a single-user tool can't copy.
- Cut wasted effort: ≥ 25% fewer "applied, never heard back" applications for users who follow ghost-risk guidance, measured over 90 days against a holdout group.

### 2.2 User goals

- See at a glance whether a listing is new, a repost or a cross-post, and how long the role has really been open.
- Never apply twice to the same position by accident. Prefer the employer's own ATS link over aggregator copies.
- Judge a company's hiring health: actively hiring, frozen, churning, or posting evergreen or ghost roles.
- Gain leverage in negotiation. A role open 120 days whose salary went up on its last repost is hard to fill.
- Keep one place per company for every recruiter, hiring manager, HR contact and interviewer, with where and when they were met.

### 2.3 Non-goals

- No browser-assisted (browser-use / logged-in session) LinkedIn capture in v1. v1 takes people only from what existing extractors return, public company pages, and user paste/import. The browser-assisted capture is sketched in §4.9 as a later phase.
- No sharing of the pooled ledger between separate self-hosted instances (federation).
- No pooling of people, emails, notes or other personal data across owners. Ever.
- No contact-enrichment services (email finders, phone lookups) or outbound messaging.
- No claim to measure true employer "time to fill". JobOps measures **time a listing was publicly open**, and the UI labels it that way.
- No company reviews, ratings scraping or financial data. Investigator covers qualitative research.
- No real-time (sub-daily) closure detection.

## 3. User personas

### 3.1 Key user types

- Active applicant (high volume)
- Targeted seeker (short list of dream companies)
- Negotiator / late-stage candidate
- Hosted instance operator (admin)

### 3.2 Persona details

- **Active applicant**: Applies to 20–50 roles a week across LinkedIn, Indeed, company ATSs and niche boards. Pain: the same role shows up 3–4 times, they can't tell fresh from stale, and they waste applications on ghost jobs.
- **Targeted seeker**: Follows 10–30 companies. Wants to know when a company starts or stops hiring, which teams are growing, and who the recruiters and hiring managers are, so they can network in before applying.
- **Negotiator**: Has interviews or an offer. Wants to know how long the role has been open, whether the salary moved across reposts, and how many similar roles are open, to judge leverage.
- **Operator**: Runs a hosted instance. Needs pooled stats that leak no user's data, plus retention and deletion controls.

### 3.3 Role-based access

**Owner** = the codebase's private data scope (`getPrivateDataScope()` / `privateDataScopeFilter` in `server/tenancy/private-scope.ts`). In local mode the owner is the tenant. In hosted mode (single tenant, many users; upstream epic `DaKheera47/job-ops#591`) the owner is the tenant **plus user**. Every private table in this feature carries `tenant_id` + `user_id` and reads through that filter. Pooling and k-thresholds count distinct owner `scopeKey`s.

- **User (owner)**: Reads pooled company stats and position histories. Reads and writes their own people, links, notes and outcome data. Opts in or out of outcome pooling for themselves (a user-scope setting).
- **Tenant owner / system admin**: Configures recheck cadence, pooling k-threshold, matching thresholds and retention (platform-scope settings, per the owner-scoped settings registry from `DaKheera47/job-ops#777`). Can't read other users' people or outcomes.
- **Self-hosted single instance**: Pooling covers every owner on that instance. No data leaves the instance.

## 4. Functional requirements

### 4.1 Listing identity & observation ledger (Priority: High)

- Every listing the app sees, whether imported or filtered out, is recorded as a **listing observation** in an instance-wide table. Stored fields: `source`, `sourceJobId`, canonical URL, `jobUrlDirect` / apply URL, ATS identifiers (Greenhouse board/job id, Lever posting id, Workday tenant + req id, Ashby, SmartRecruiters, etc.), normalized title, normalized employer, location, remote flag, salary min/max/currency, `datePosted` as reported, content hash of the normalized description, `firstSeenAt`, `lastSeenAt`, `seenCount`, `status` (open / presumed_closed / closed), `closedAt`, `closeReason`, `closeConfidence`.
- On each sighting it records a **revision** when the content hash, title, salary, location or `datePosted` changed. The full history is kept, so updates and relists can be told apart.
- Owner `jobs` rows reference their observation and position. The import-time fuzzy dedupe stops discarding: duplicates are linked to the same position, and only one row per position appears in the default job list view.
- `CI-001`: As an active applicant, I want every listing the app sees to be recorded with its IDs and dates, so that reposts and updates can be detected later.
  - AC: After a pipeline run, every extractor result (imported or filtered) has exactly one observation keyed by (`source`, `sourceJobId`), or by canonical URL when `sourceJobId` is null.
  - AC: A changed `datePosted`, content hash, salary or title on a later sighting creates a revision row. Unchanged sightings only update `lastSeenAt` and `seenCount`.
  - AC: Observation tables hold no tenant id, user id or personal data, as verified by a schema test.

### 4.2 Position clustering — cross-post & repost mapping (Priority: High)

- A **position** is one real role at one company. Each observation belongs to exactly one position.
- Link taxonomy, stored on each link and shown in the UI:

  | Link type | Rule |
  |---|---|
  | `cross_post` | Different source, overlapping open windows, title + description match |
  | `repost` | Same company + match, new `sourceJobId` after the previous one closed or within 30 days of it |
  | `refresh` | Same `sourceJobId`, `datePosted` moved forward, content unchanged ("bump") |
  | `edit` | Same `sourceJobId`, content hash changed |
  | `relist` | Match to a position closed ≥ 30 days earlier (new hiring round) |
  | `aggregator_copy` | Listing on an aggregator whose apply URL resolves to an ATS listing already seen |

- Matching pipeline: (1) **block** by company registry id (§4.6) and normalized title family; (2) **exact keys** first: ATS ids and resolved apply URL; (3) **score** with title similarity (existing `calculateSimilarity`), location match, description similarity (shingle/MinHash Jaccard on normalized text) and salary overlap; (4) auto-link at score ≥ 0.90, queue as a suggestion at 0.75–0.90, below 0.75 a new position. Thresholds are configurable.
- Different locations or seniority levels of the same title at one company are separate positions unless the description is ≥ 0.95 similar and the source shows them as one multi-location requisition.
- `CI-002`: As an active applicant, I want cross-posted copies of one role grouped, so that I see each role once with all the platforms it is on.
  - AC: The job list shows one card per position with platform badges and a count. Expanding it lists every observation with source, first seen and link.
  - AC: The employer's own ATS link is marked "Apply direct" and sorted first when one exists.
- `CI-003`: As an applicant, I want a warning when a job I'm viewing belongs to a position I already applied to, so that I don't apply twice.
  - AC: The job detail and the "mark applied" action show "You applied to this position on {date} via {source}" when any job of the same owner and position has `appliedAt` set.
  - AC: The warning also appears when the position was relisted, with the text "relisted since you applied".
- `CI-004`: As a user, I want to confirm, reject or split suggested matches, so that wrong merges don't corrupt stats.
  - AC: Suggestions with scores 0.75–0.90 appear in a review queue on the company page. Each can be accepted, rejected or split in ≤ 2 clicks.
  - AC: A rejected pair is never auto-suggested again. A user's correction applies to them at once, and becomes a pooled correction only after ≥ 2 distinct owners agree.

### 4.3 Closure detection (Priority: High)

- **Passive**: An observation becomes `presumed_closed` when a run that covers its source and query no longer returns it, and `lastSeenAt` is more than 7 days old. It returns to `open`, as an `edit` or `refresh`, if seen again.
- **Scheduled recheck**: Once every 7 days, every open or presumed-closed observation linked to at least one owner's job (any status) or to a followed company gets an HTTP recheck of its direct or ATS URL. Requests use the existing browser-utils retry and challenge handling, with per-host rate limits.
- **On-search recheck**: When a pipeline run searches a source, observations of that source that match the run's query and were not returned are rechecked in the same run, capped at N = 50 per run (configurable).
- A listing counts as closed on HTTP 404/410, an ATS "no longer accepting applications" or "position filled" marker, a redirect to the board or careers root, or removal from the company's careers feed (watchlist sources).
- `closedAt` is the midpoint of [last seen open, first confirmed closed]. `closeConfidence` is high when that window is ≤ 7 days, medium when ≤ 14 days, low otherwise. Stats weight or exclude records by confidence.
- `CI-005`: As a user, I want the app to detect when a listing closes, so that "days open" stats are accurate.
  - AC: A listing removed from an ATS is marked closed within ≤ 7 days if linked to an owner's job, else at the next search run covering it.
  - AC: Recheck failures (timeout, challenge page) never mark a listing closed. After 3 consecutive failures it is flagged `unknown`.
  - AC: Recheck traffic stays ≤ 1 request per host per 5 s by default.

### 4.4 Company & position stats (Priority: High)

Stats are computed from the pooled observation ledger (listing facts) plus owner-private outcome data. They are recomputed incrementally after each pipeline run and weekly recheck, and cached in a stats snapshot.

**Position-level (shown on job detail):**
- Days open: first seen to now or `closedAt`, plus "first posted {date}" from the earliest `datePosted` across all observations.
- Repost count, refresh count, average repost interval.
- Salary drift: first vs latest range, shown as a delta.
- Title or level drift, e.g. "Senior → Mid" across reposts.
- Platform footprint and which platform listed it first.
- **Ghost-risk score** (0–100, with each factor shown): open > 30 days, reposts ≥ 2 without changes, refresh-only bumps, no salary, aggregator-only (no ATS source), the user was rejected and then the role was reposted, and the company has a high evergreen ratio. Weights are documented, and the score shows a "why" breakdown. No single factor can push the score above 60.

**Company-level (shown on the company page):**
- Open positions now, and new positions in the last 30 and 90 days.
- Hiring velocity: weekly new-position time series over 12 months, and the trend vs the prior 90 days.
- Median and P75 days open for closed positions. Still-open positions are shown separately ("N still open, median age X"), never mixed into the closed median. Evergreen positions are excluded from the median.
- Repost rate (% of positions reposted at least once) and median repost interval.
- **Evergreen roles**: positions open > 90 days, or relisted ≥ 3 times in 12 months.
- Salary transparency rate (% of positions with a range) and median range by function.
- Function, seniority and location/remote mix, and how it shifted between the last two quarters.
- Posting channels: share of positions on the company's own ATS vs boards vs aggregators.
- Posting rhythm: day-of-week and month histogram.

**Owner-private outcome stats (from `jobs`, `stage_events`, `post_application_messages`, `interviews`):**
- The user's applications to the company, response rate, median days to first response, furthest stage reached, ghosted count (no reply within 30 days), interview count.

**Opt-in pooled outcome stats (hosted only):**
- Response rate and median days to first response across owners. Shown only when ≥ 5 distinct owners contributed (k-threshold configurable, minimum 5). Opt-in per user, off by default.

- `CI-006`: As a targeted seeker, I want a hiring-activity panel per company, so that I can tell whether it is actively hiring, frozen or churning.
  - AC: The company page shows the metrics above. Each metric shows its sample size (n) and "insufficient data" when n < 5.
  - AC: Every metric has a tooltip that defines it in one sentence, e.g. "Days the listing was publicly visible, not the company's time-to-hire".
- `CI-007`: As an applicant, I want a ghost-risk badge with reasons on each job, so that I can deprioritize stale listings.
  - AC: Badge levels are low (< 35), medium (35–64) and high (≥ 65). Clicking it shows each contributing factor and its points.
  - AC: Job list can be filtered and sorted by ghost risk.
- `CI-008`: As a negotiator, I want days-open and salary-drift for my position, so that I can judge my leverage.
  - AC: Job detail shows days open, repost count and salary drift whenever the position has ≥ 2 observations or ≥ 14 days of history.

### 4.5 People graph (Priority: High)

Extends `investigator_people`, which becomes owner-scoped (adds `user_id`, see §8.6). Never pooled.

- **Capture sources**, each stored as a `person_sighting` with a source kind, a link to the job or message, the raw evidence excerpt and a timestamp:
  1. **Job descriptions**: names, titles and emails in JD text ("reach out to", "reports to", "your recruiter"), plus the existing `jobs.emails` field. LLM extraction with the evidence span required.
  2. **Inbox messages**: senders of `post_application_messages` that matched a job or company (`senderName`, `fromAddress`, `fromDomain`), plus signature title parsing. Generic senders (`no-reply@`, ATS notification domains) are not people.
  3. **Interviews & notes**: interviewer names on `interviews` (new optional `interviewers` field) and names mentioned in `job_notes` (suggested, user confirms).
  4. **LinkedIn "posted by"**: job poster / hiring team returned by extractors (JobSpy LinkedIn), when present.
  5. **Resharers of a listing**: people shown as resharing a listing, captured only when their current company matches the listing's company. Otherwise they are stored as `external_referrer` on the job only.
  6. **LinkedIn company profile**: people listed on the public company page (leadership / featured), or pasted or imported by the user. The full logged-in People tab is a later phase (§4.9).
- **Role types** (extends the existing enum): `recruiter`, `agency_recruiter`, `sourcer`, `talent_acquisition`, `hr`, `hiring_manager`, `interviewer`, `executive`, `founder`, `employee`, `resharer`.
- **Identity resolution** within an owner's data: exact match on email or profile URL merges automatically. Name + company with similarity ≥ 0.9 becomes a merge suggestion. A person can have multiple emails and profile URLs.
- **Agency recruiters** link to the agency's company and to each client company they recruited for. They are never counted as client-company employees.
- **Person view**: role, company, sources (chips), first and last seen, linked jobs and positions with relation (`posted_by`, `recruiter_for`, `interviewed_me`, `emailed_me`, `hiring_manager_for`, `reshared`), message count, and last interaction date.
- `CI-009`: As a user, I want people I meet during my search captured automatically into the company's people list, so that I don't track them by hand.
  - AC: A matched inbox email from `jane@acme.com` creates or updates a person under Acme with source "Inbox" within one sync cycle.
  - AC: Each auto-captured person shows source evidence (excerpt + link). Low-confidence captures (< 0.7) need user confirmation before they appear in the main list.
- `CI-010`: As a targeted seeker, I want to see every job and interaction tied to a person, so that I know whom to contact and what history we share.
  - AC: The person view lists every linked job, position and message with dates, and a "last contacted" date.
- `CI-011`: As a user, I want to edit, merge, hide or delete any captured person, so that my data stays accurate and under my control.
  - AC: Deleting a person hard-deletes the person, their sightings and links. The person is added to a per-owner suppression list (hashed email / profile URL) so they are not re-captured.
  - AC: Export of all of the owner's people as CSV/JSON is available. CSV cells that start with `=`, `+`, `-` or `@` are escaped (no formula injection).

### 4.6 Company registry & dossier auto-link (Priority: High)

- An instance-wide **company registry** (no personal data) holds the canonical name, aliases, normalized domains, ATS identifiers (board tokens / tenant slugs), LinkedIn company URL, and parent/subsidiary links. Matching uses the existing `normalizeCompanyName` / `normalizeCanonicalKey` plus legal-suffix stripping, then domain match.
- Every imported job gets a lightweight Investigator dossier, created automatically if missing (`linkReason: seeded`), referencing its registry id. Research runs stay manual as today.
- Staffing agencies and aggregators named as employer ("Confidential", "Hays", "Robert Half") are flagged `is_intermediary`. Their listings are attributed to the client company only when the client is identified in the JD. Otherwise they sit under an "Unknown client via {agency}" bucket that is excluded from company stats.
- `CI-012`: As a user, I want jobs from "Acme", "Acme Inc." and "ACME GmbH" to land on one company page, so that stats and people aren't split.
  - AC: Those variants resolve to one registry entry and one dossier per owner. Users can merge or split companies, which reuses `dossierMergeService`.

### 4.7 Insights & alerts (Priority: Medium)

- Notify in-app (no email in v1) when:
  - a followed company's hiring velocity changes ±50% vs its 90-day baseline (≥ 5 positions);
  - a position the user applied to is reposted or relisted;
  - a position the user saved closes;
  - a salary range changes on a saved or applied position.
- `CI-013`: As an applicant, I want to know when a role I was rejected from or ghosted on gets reposted, so that I can decide whether to reapply or contact the recruiter.
  - AC: The alert links both observations and the known recruiter(s) for the position.
- `CI-014`: As a targeted seeker, I want a weekly digest card on the dashboard listing hiring changes at the companies I follow.
  - AC: The digest lists ≤ 10 changes, sorted by magnitude, each linking to the company page.

### 4.8 Authorization & tenancy (Priority: High)

- All private tables (`jobs`, dossiers, people, sightings, outcome data, alerts) are owner-scoped: `tenant_id` + `user_id`, read through `privateDataScopeFilter`. Investigator dossier and people tables gain `user_id` as part of this feature (§8.6).
- Global tables (registry, observations, positions, links, stats snapshots) are readable by every owner and writable only by server pipelines. Users influence them only through the correction flow (CI-004), which applies a pooled change only after ≥ 2 distinct owners agree.
- `CI-015`: As an operator, I want a guarantee that no user can see another user's people, notes, applications or outcomes (across tenants, and across users of one tenant in hosted mode), even through pooled stats.
  - AC: Automated tests cover every new endpoint for cross-tenant and, in hosted mode, cross-user reads, and a pooled outcome stat with < k contributors returns `null`.

### 4.9 Later phase (out of scope v1): Browser-assisted LinkedIn capture

Sketched now so v1's data model can take it later without a migration. Not built in v1.

- **What it adds**: Capture from LinkedIn pages that need a login, using the user's own logged-in browser session through browser-use:
  - the company **People** tab, filtered by keywords such as "recruiter", "talent", "hiring", or the job's function;
  - the **"Meet the hiring team"** block on a job page;
  - **reposts and reshares** of a listing, with each resharer's current company;
  - a person's **profile headline and current role**, refreshed on demand.
- **Trigger**: Always started by the user from a company page or job ("Scan LinkedIn people"), never run in the background. It shows a preview of the people found, and the user picks which to save.
- **Flow**: `peopleCapture.fromBrowserSession(companyId | jobId)` → browser-use task opens the page in the user's session → extracts name, headline, profile URL and role hints → identity resolution (§4.5) → sightings with `source_kind = linkedin_browser` and the evidence excerpt.
- **Limits**: ≤ 1 scan per company per 24 h, ≤ 50 profiles per scan, human-like pacing. The scan stops on any checkpoint or captcha page and reports it to the user.
- **What v1 must already have for this**: the `linkedin_browser` value in the source-kind enum, `profile_url` as an identity key, the `resharer` role, and the preview-then-confirm capture UI (reused from low-confidence confirmation in CI-009).
- **Future story** `CI-016`: As a targeted seeker, I want to scan a company's LinkedIn people from my own browser session, so that recruiters and the hiring team are added without manual copying.
  - AC: Each scan shows a preview; only confirmed people are saved, each with source "LinkedIn (browser)" and the profile URL.
  - AC: A checkpoint or captcha stops the scan with a clear message and saves nothing partial without confirmation.

## 5. User experience

### 5.1 Entry points & first-time user flow

- **Job list**: Position cards with platform badges, "Repost ×3", a ghost-risk badge and an "Applied before" warning.
- **Job detail**: A "Listing history" strip (timeline of observations, revisions and close/reopen) and a "People on this job" box.
- **Company page** (Investigator dossier): new tabs **Hiring activity**, **Positions** and **People** (the existing People tab, upgraded).
- **First run**: A one-time backfill builds observations and positions from existing `jobs` rows. History before backfill is marked "since {date}" so it is not shown as reliable.

### 5.2 Core experience

- **Discover**: The pipeline imports listings, observations are recorded, positions linked and cards collapsed. The user sees fewer, richer cards.
- **Assess**: The user opens a job and sees days open, reposts, salary drift, ghost risk and the direct ATS link. This decides apply / skip in seconds.
- **Apply**: The duplicate warning prevents re-applying. The applied position is followed automatically.
- **Engage**: Inbox replies and interviews add people automatically. The company page becomes the user's account plan: people, history, stats, research.
- **Follow-up**: Alerts surface reposts, closures and hiring changes.

### 5.3 Advanced features & edge cases

- The same title at the same company in multiple cities becomes separate positions, unless it is one multi-location requisition.
- Multiple headcount for one role, e.g. "Software Engineer" ×5 with one evergreen requisition: flag as evergreen, exclude from the median.
- A recruiter moves companies: their person record keeps history, and current company updates from the latest sighting.
- An agency listing with a hidden client goes under "Unknown client via {agency}". It is relinked when the client is later identified.
- Extractor `datePosted` is unreliable (relative "3 days ago", or refreshed on every bump): store raw and parsed values, and prefer `firstSeenAt` for days-open when they disagree by > 7 days.
- An ATS returns 200 with a soft "job not found" page: per-ATS closed-page detectors, with a fallback LLM classifier at confidence ≥ 0.8.
- A listing deleted and recreated with a new id on the same day counts as `repost` with interval 0, flagged as "id churn".
- A user deletes a job: the observation and position stay (pooled, non-personal); the owner's link is removed.
- A company acquisition or rename: the registry supports alias and parent links, and stats can be shown combined or split.

### 5.4 UI/UX highlights

- Every stat shows n and a one-sentence definition. Stats with n < 5 are shown greyed with "insufficient data".
- Plain wording for listing time: "Listed 74 days", never "time to hire".
- The ghost-risk badge always explains itself and never says "fake"; it says "likely stale".
- People chips are colored by source (JD, Inbox, Interview, LinkedIn).
- Charts follow the existing design system and dataviz guidance: one weekly velocity sparkline and one days-open distribution.

## 6. Narrative

Mia follows 15 companies. On Monday her pipeline finds 140 listings, which JobOps folds into 62 positions. The "Platform Engineer" card at Acme shows LinkedIn, Indeed and Greenhouse badges, "Listed 81 days · reposted 2× · salary +8% on last repost · ghost risk: medium (aggregator copies, long open)", and an "Apply direct" link to Greenhouse. A different Acme card warns "You applied to this position on Sep 2; it was relisted Nov 30". On the Acme company page she sees new positions are down 60% vs last quarter, with a 47-day median listing time. She also sees three people: the recruiter who emailed her in September, the hiring manager named in the JD, and a resharer from the platform team. She skips the relisted role, messages the hiring manager about the new one, and uses the 81-day/raised-salary history in her offer discussion two weeks later.

## 7. Success metrics

### 7.1 User-centric metrics

- Duplicate applications per user (same position) = 0 after the warning ships, vs a pre-launch baseline from historical data.
- ≥ 60% of users who view a position card with ghost risk ≥ 65 skip or deprioritize it (proxy: no apply within 7 days).
- People captured automatically per active applicant: ≥ 5 per month, with ≤ 10% deleted or rejected by the user.
- Company page weekly visit rate: ≥ 40% of WAU (see 2.1).

### 7.2 Business metrics

- Hosted retention: +5 pts in 8-week retention for users who visit ≥ 3 company pages vs those who don't.
- Pooled ledger coverage: ≥ 70% of positions shown to any user have observations from ≥ 2 owners, 6 months after launch.

### 7.3 Technical / AI evaluation

- Position linking: precision ≥ 95%, recall ≥ 85% on a labeled set of ≥ 500 pairs, covering every link type.
- Close detection: ≥ 80% of closed listings dated within 7 days, and a false-closed rate ≤ 2%.
- People extraction (JD + email signature): precision ≥ 90%, recall ≥ 75%. Every extracted person has an evidence span.
- Performance: company page stats load ≤ 300 ms p95 from snapshot, for companies with ≤ 5,000 observations. Incremental linking adds ≤ 10% to pipeline run time.

## 8. Technical considerations

### 8.1 Architecture overview

```
extractors ──► discover-jobs ──► [NEW] observationService.record()  (global: listing_observations, listing_revisions)
                                     │
                                     ├─► [NEW] companyRegistry.resolve()  (global: company_registry, company_aliases)
                                     ├─► [NEW] positionLinker.link()      (global: positions, position_links, link_suggestions)
                                     ▼
                              import-jobs (owner jobs.observation_id / position_id; stop discarding dupes)
                                     │
                                     ├─► dossierService.ensureForJob()     (owner: investigator_dossiers.company_registry_id)
                                     └─► peopleCapture.fromJob()           (owner: investigator_people, person_sightings, person_links)

post-application sync ──► peopleCapture.fromMessage()
interviews / notes     ──► peopleCapture.fromInterview() / fromNote()
scheduler (weekly) + pipeline run ──► [NEW] recheckService ──► observation status / closedAt
stats worker (after run, after recheck) ──► company_stats_snapshots, position_stats (global) + owner outcome stats on read
```

New tables, all SQLite/Drizzle, matching existing conventions:

- Global: `company_registry`, `company_aliases`, `listing_observations`, `listing_revisions`, `listing_texts`, `positions`, `position_links`, `link_suggestions`, `link_corrections`, `company_stats_snapshots`.
- Owner-scoped (`tenant_id` + `user_id`): `person_sightings`, `person_links`, `people_suppressions`, `company_intel_alerts`. Columns added to `jobs` (`observation_id`, `position_id`), `investigator_dossiers` and the other investigator tables (`user_id`; plus `company_registry_id` on dossiers), `investigator_people` (`emails`, `first_seen_at`, `last_seen_at`, `agency_company_id`, extended `person_type` enum) and `interviews` (`interviewers` JSON).

### 8.2 AI system requirements

- The LLM is used only for (a) borderline position matches (0.75–0.90) as a tie-breaker, (b) people extraction from JD and email-signature text, and (c) soft-404 page classification. All go through the existing LLM service and its provider settings.
- Every LLM output must cite an evidence span. Results without one are discarded.
- Evaluation: a labeled fixture set kept in-repo under `orchestrator/src/server/services/company-intel/__fixtures__`, run in CI against a deterministic mock, with a manual eval script for live models.

### 8.3 Integration points

- `shared/src/job-matching.ts`: reuse the normalizers and `calculateSimilarity`, and change the import step from discard to link.
- `services/investigator/*`: dossiers, people, timeline (new event types `position_linked`, `listing_closed`, `person_captured`), merge.
- `services/post-application/*`: hook after message matching.
- `watchlist/*`: careers feeds serve as authoritative open/closed sources.
- `extractors/browser-utils`: rechecks (`withRetry`, challenge detection).
- `extractors/jobspy`: surface LinkedIn poster / hiring-team fields if present (TBD per extractor).

### 8.4 Security & privacy

- **Hard split**: global tables hold only public listing facts and company facts. A schema test forbids email, person name or tenant/user id columns in global tables.
- **JD text in the global ledger (decision on Q3)**: the full normalized description is stored once per distinct content hash in `listing_texts(content_hash, text_compressed, minhash_signature)`. Revisions point to a hash, so identical reposts cost nothing. Reasons: matching needs the text for borderline LLM checks and description-similarity rescoring when thresholds change; salary, title and requirement drift is shown as a text diff between revisions; and stats can be recomputed later without rescraping closed listings. A precomputed MinHash signature serves blocking, so matching never scans full text. Contact details (emails, phone numbers) are stripped from the stored text before saving; the owner's own `jobs.job_description` keeps the original for people capture.
- People data stays owner-scoped, with no reads across owners. It supports hard delete, suppression, export, and a configurable retention (default: delete people with no sighting in 24 months).
- LinkedIn in v1: no logged-in capture and no automated browsing beyond existing extractors. Browser-assisted capture comes in the later phase (§4.9).
- Pooled outcome stats: opt-in, k ≥ 5 owners, no per-owner breakdowns, and differential suppression of small cells.

### 8.5 Potential challenges

- Extractor coverage: not every source exposes stable ids or post dates, which lowers linking and close accuracy for those sources. Show per-source reliability.
- Rechecks hit anti-bot pages. Use per-host budgets and back-off, and never infer closure from a challenge page.
- The size of the global table on hosted: about 1M observations a year is fine on SQLite with the right indexes. Re-evaluate at 10M.
- Backfill quality for existing jobs: history starts at backfill, and stats say so.

### 8.6 Coordination with in-flight work (checked 2026-12-08)

Checked against open issues and PRs in this fork and in upstream `DaKheera47/job-ops` (#n references below are upstream unless marked "fork").

| Item | Impact | Decision |
|---|---|---|
| Upstream epic #591 (hosted single-tenant multi-user), #413/#450 (private workspaces) | Privacy boundary is the **user** in hosted mode, not the tenant | Owner-scoped tables via `privateDataScopeFilter`; pooling and k count owners. The investigator tables gain `user_id` (new task, Phase 1) |
| Upstream PR #777 / fork #67 (settings scoped by owner) | New settings must declare scope and edit policy | Thresholds and cadence: platform scope; outcome pooling opt-in: user scope |
| Fork PR #68 (investigator audit fixes; open) | Touches `schema.ts`, `migrate.ts`, `investigator-domain.ts`, the timeline enum and people extraction | Land #68 first; DB and people tasks rebase on it and reuse its fixed name extraction |
| Fork issue #52 (timeline CHECK constraint missing new event types) | Adding enum values without rebuilding the CHECK constraint breaks inserts | Every enum extension (timeline `event_type`, `person_type`) ships with a table-rebuild migration and a migrate test; all timeline additions land in one migration |
| Upstream #358 (eager duplicate matching removed from job list for performance) | List responses must stay cheap | The list reads precomputed columns or one batched join; no per-request matching or stats |
| Upstream PR #786 (preserve pipeline run details across restarts) | It changes the `pipeline_runs` rebuild and `result_summary` | The new `linked` import count goes into `result_summary`; rebase on #786 if it lands |
| Upstream PR #362 (URL ingestion), #692 (PDF import), fork `manualJob` | Manual imports skip the pipeline discover step | Observations are recorded for manual and URL imports too |
| Upstream PR #791 (lean scoring mode) | LLM cost controls | JD people extraction has its own toggle and is off when lean scoring is on |
| Upstream PRs #793 (include/exclude filters) and #795 (CSV export) | Same job-list filter bar, URL params and CSV serializer | The ghost-risk filter follows the `useFilteredJobs` and URL-param pattern; people export reuses the CSV serializer and its formula escaping |
| Upstream PRs #761 (IMAP), #547 (O365); fork has Gmail/IMAP/O365 syncs | Each provider matches emails separately | Inbox people capture hooks the shared message repository decision path, so it works for every provider |
| Upstream #649 (Hiring Cafe expired job), watchlist Greenhouse/Workday/Ashby/BambooHR adapters | Existing closed-listing knowledge | The closure detectors reuse them |
| Upstream #685 (resolve country for city-only locations) | Better location matching | The linker uses normalized location evidence and benefits automatically |
| Upstream #398/#447 (scheduled/background pipeline runs) | More frequent runs | On-search recheck hooks the end of the pipeline run, so it covers scheduled runs without changes |
| Upstream extractor PRs #815, #820–#824 | New sources without guaranteed stable ids | Observations fall back to the canonical URL; per-source id coverage is logged |
| Fork #38 (people research deep-dive), fork #35 (run details) | Adjacent Investigator features | The person drawer leaves a "Research this person" entry point for #38; no overlap with #35 |

## 9. Milestones & sequencing

### 9.1 Project estimate

- Large: about 6–8 weeks for 1–2 engineers across 5 phases.

### 9.2 Suggested phases

1. **Phase 1, Ledger & identity (2 wks)**: company registry, observations + revisions, ATS id parsing, import change from discard to link, backfill, `jobs.observation_id/position_id`, owner scoping (`user_id`) for the investigator tables. Stories CI-001, CI-012. Starts after fork PR #68 lands.
2. **Phase 2, Position linking (1.5 wks)**: blocking + scoring + link taxonomy, suggestion queue, collapsed cards, duplicate-application warning. Stories CI-002 to CI-004.
3. **Phase 3, Closure & stats (1.5 wks)**: passive + weekly + on-search recheck, stats snapshots, Hiring activity tab, ghost risk. Stories CI-005 to CI-008.
4. **Phase 4, People graph (1.5 wks)**: capture from JD, inbox, interviews/notes, LinkedIn poster/resharer/company page, identity resolution, person view, delete/suppress/export. Stories CI-009 to CI-011.
5. **Phase 5, Pooling & insights (1 wk)**: opt-in pooled outcomes with k-threshold, alerts, weekly digest, tenancy test sweep. Stories CI-013 to CI-015.
6. **Later, Browser-assisted LinkedIn capture**: §4.9, story CI-016. Not scheduled.

### 9.3 Technical risks

- False merges damage trust → conservative auto-link threshold, user split, correction feedback.
- Recheck cost and blocks → 7-day cadence, scope limited to linked/followed listings, per-host budgets.
- Global text storage growth → one row per distinct content hash, compressed; at about 1M observations a year this stays in the low GBs.

## 10. User stories

| ID | User story | Priority | Acceptance criteria |
|----|-----------|----------|---------------------|
| CI-001 | As an active applicant, I want every listing seen recorded with IDs, dates and revisions so reposts/updates can be detected. | High | One observation per (source, sourceJobId) or canonical URL; revision row on change of datePosted/hash/salary/title; no PII, tenant or user ids in global tables (schema test). |
| CI-002 | As an active applicant, I want cross-posted copies grouped into one position card. | High | One card per position with platform badges; expandable observation list; "Apply direct" ATS link sorted first. |
| CI-003 | As an applicant, I want to be warned before applying to a position I already applied to. | High | Warning with date + source on detail and on "mark applied"; "relisted since you applied" variant. |
| CI-004 | As a user, I want to confirm/reject/split suggested matches. | High | 0.75–0.90 scores go to review queue; ≤ 2 clicks per action; rejected pairs never re-suggested; pooled correction needs ≥ 2 owners. |
| CI-005 | As a user, I want closures detected so days-open is accurate. | High | Closed within ≤ 7 days for linked listings; recheck failures never close; flagged unknown after 3 failures; ≤ 1 req/host/5 s. |
| CI-006 | As a targeted seeker, I want a hiring-activity panel per company. | High | All §4.4 company metrics with n shown; "insufficient data" when n < 5; one-sentence definition tooltips. |
| CI-007 | As an applicant, I want a ghost-risk badge with reasons. | High | Low/med/high at 35/65; factor breakdown on click; filter and sort in job list; no single factor > 60. |
| CI-008 | As a negotiator, I want days-open and salary drift for my position. | High | Shown when ≥ 2 observations or ≥ 14 days history. |
| CI-009 | As a user, I want people auto-captured from JDs, inbox, interviews/notes, LinkedIn poster/resharers/company page. | High | Inbox sender at company domain captured within one sync; evidence on every capture; < 0.7 confidence needs confirmation; generic senders excluded. |
| CI-010 | As a targeted seeker, I want each person's linked jobs and interactions. | High | Person view lists jobs, positions, messages with dates and last-contacted. |
| CI-011 | As a user, I want to edit/merge/hide/delete people and export them. | High | Hard delete + suppression list; CSV/JSON export; auto-merge on email/profile URL; suggestions on name+company ≥ 0.9. |
| CI-012 | As a user, I want company name variants to resolve to one company. | High | "Acme"/"Acme Inc."/"ACME GmbH" → one registry entry + dossier; intermediaries flagged and excluded from client stats; merge/split available. |
| CI-013 | As an applicant, I want an alert when a role I was rejected from/ghosted on is reposted. | Medium | In-app alert linking both observations and known recruiters. |
| CI-014 | As a targeted seeker, I want a weekly digest of hiring changes at followed companies. | Medium | ≤ 10 items sorted by magnitude, each linking to company page. |
| CI-015 | As an operator, I want no leakage of people/outcomes between owners. | High | Cross-tenant and hosted cross-user tests on every new endpoint; pooled outcome stat with < k contributors returns null. |
| CI-016 | (Later phase) As a targeted seeker, I want to scan a company's LinkedIn people from my own browser session. | Later | Preview-then-confirm; source "LinkedIn (browser)" + profile URL; stops cleanly on checkpoint/captcha. |

## 11. Open questions

None. All resolved:

- **Q1**: The repost/relist window is a setting with a default of 30 days. It is calibrated once on the backfill data (Phase 2 calibration task): compute the gap distribution between consecutive matching listings per company, and set the cut-off at the valley between the short-gap (repost) and long-gap (new hiring round) groups. The result is written into the setting's default.

- **Q2**: Browser-assisted LinkedIn capture is out of scope for v1 and sketched as a later phase in §4.9.
- **Q3**: Full normalized JD text is stored globally, deduplicated by content hash, with contact details stripped (§8.4).
- **Q4**: Legal topics are not part of this PRD.
- **Q5**: Federation between self-hosted instances is out of scope (§2.3).

## 12. Research references

- Ghost-job prevalence and signals: [Kickresume ghost jobs study](https://www.kickresume.com/en/press/ghost-jobs-study/), [Resume Builder](https://www.resumebuilder.com/ghost-jobs/), [Built In](https://builtin.com/articles/ghost-jobs), [Enhancv 2026 survey vs BLS](https://enhancv.com/blog/ghost-jobs-survey-2026-bls-data-comparison/)
- Time-to-fill definitions & benchmarks: [Workable time-to-hire by industry](https://resources.workable.com/tutorial/time-to-hire-industry), [Paylocity time to fill](https://www.paylocity.com/resources/glossary/time-to-fill/), [Indeed time-to-fill vs time-to-hire](https://www.indeed.com/hire/c/info/time-to-fill-vs-time-to-hire)
- Posting data as hiring signal: [TheirStack job data guide](https://theirstack.com/en/docs/guides/how-to-use-job-data-for-investment-research.md), [Revelio Labs job posting trends](https://www.reveliolabs.com/blog/job-posting-data-trends), [Indeed Hiring Lab](https://hiringlab.indeed.com/?p=19670)
- Job dedup / entity resolution: [arXiv 2406.06257](https://arxiv.org/abs/2406.06257), [Cedefop OJA deduplication](https://www.cedefop.europa.eu/files/session4.2_-_oja_deduplication.pdf), [US10043157B2](https://patents.google.com/patent/US10043157), [dev.to: dedupe across boards](https://dev.to/get_anything/the-same-job-is-posted-on-three-boards-heres-how-to-deduplicate-job-listings-properly-2862)
