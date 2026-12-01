# Architecture decision records

Short records: decision, alternatives considered, consequences. Status: accepted unless noted.

## ADR-001 Authentication, sessions and throttling
- **Decision:** Better Auth 1.7 with the username plugin and database sessions, called only via `auth.api.*` from our route handlers (no catch-all auth route). Public sign-up is disabled; accounts are created by admins or the CLI. Passwords use Better Auth's default scrypt (N=16384, r=16, p=1, 64-byte key, 16-byte random salt, NFKC). Better Auth requires a unique email, so we store a synthetic `<uuid>@accounts.invalid` (RFC 2606) that is never shown or mailed. Throttling uses our own PostgreSQL fixed-window counters: 10 failures per account per 15 min, and 600 attempts per IP per 10 min (sized for shared school networks). Better Auth's IP-only limiter is disabled.
- **Alternatives:** Auth.js credentials (discouraged by its docs for this use); a hand-written session table (rejected: custom session protocol, §23.2); Redis rate limiting (no measured need; adds a service).
- **Consequences:** No email, OTP or self-service recovery (admin-assisted reset only). Admin MFA is a recorded gap (Post-MVP: Better Auth `twoFactor`). Sessions cannot be cookie-cached, so revocation takes effect on the next request at the cost of one DB read per request.

## ADR-002 Data model and versioning
- **Decision:** Question bank uses `question` → immutable `question_version` → 4 `question_option` rows with stable UUIDs. Publishing freezes draft items into `exam_version` + `exam_question` slots + `grading_revision` #1 with `grading_key` rows. Attempts pin `exam_version_id`. Membership is proven by composite foreign keys. The assigned order is the immutable slot order and fixed option positions (randomisation is Post-MVP, so no per-attempt order table).
- **Alternatives:** JSON snapshot per attempt (weaker constraints); mutable questions with audit (breaks reproducibility).
- **Consequences:** Edits create new versions; drafts follow the new version and published exams never change. Adding randomisation later needs an `attempt_slot_order` table and a migration.

## ADR-003 Server time, deadline and admission
- **Decision:** PostgreSQL `clock_timestamp()` read after the attempt row lock is the only clock. `deadline = LEAST(start + duration, closes_at)`; it is NULL only for untimed practice without a close time. A mutation is admitted iff `now < deadline`, with no grace window. Manual elapsed = receipt − start (bounded); expiry elapsed = deadline − start. All sessions run in UTC (DB default via migration).
- **Alternatives:** App-server clock (skew across instances); a grace window (gives extra answer time).
- **Consequences:** Network delay near the deadline can cause a late click to be rejected; students are told saved answers are submitted. A verified adapter defect (non-UTC session shifts `timestamptz`) is prevented by the migration plus a regression test.

## ADR-004 Concurrent saves and multiple tabs
- **Decision:** Attempt-level revision compare-and-swap under the row lock, with `mutationId` dedupe (last mutation). The client keeps one batch in flight and retries the same batch with the same `mutationId`. A single `controller_token` per attempt: explicit takeover rotates it and other tabs and devices become read-only.
- **Alternatives:** Per-answer timestamps (client clock trust); a heartbeat lease for tab ownership (constant DB writes); BroadcastChannel only (not cross-device).
- **Consequences:** No heartbeat writes. A takeover from another device is always explicit. Conflicts return the canonical answers, and the UI keeps the student's selections and re-queues them.

## ADR-005 Grading inside the submit transaction
- **Decision:** Pure `gradeAttempt()` runs in the same short transaction as finalisation. The attempt row lock serialises submit, save and expiry. DB errors roll back; a key-data fault commits SUBMITTED with a NULL score plus a `GRADE_ATTEMPT` job (same transaction = outbox). Grade history goes to `attempt_grade` (unique per revision).
- **Alternatives:** Asynchronous grading queue (unneeded for 20–40 MCQs; adds latency and moving parts).
- **Consequences:** Submit latency includes grading (one indexed read of ≤ 500 keys). There are never fake 0 or 1 scores.

## ADR-006 Per-exam ranking
- **Decision:** SQL `RANK() OVER (ORDER BY score DESC, elapsed_ms ASC)` over one exam's eligible rows (OFFICIAL, GRADED, not void, latest grading revision), paginated. Own rank = 1 + count strictly better (partial index `attempt_ranking`). Status is FINAL only after close, no in-progress or ungraded official attempts, and no stale revisions. No cache, because measured cost is about 11 ms for 5,000 rows (docs/architecture.md).
- **Alternatives:** Materialised leaderboard table (invalidation complexity); a per-submission counter (contended row).
- **Consequences:** Cost grows linearly with one exam's participants. Revisit with a bounded cache if staging shows leaderboard p95 above target at 5,000.

## ADR-007 Jobs and scheduling
- **Decision:** A durable `job` table with dedupe keys, leases (120 s), exponential backoff, max attempts and a visible FAILED state. The dispatcher `/api/internal/jobs/run` is authenticated by `Bearer CRON_SECRET`, bounded to 20 s, and also runs expiry reconciliation. An external scheduler calls it every minute with POST, which works on every Vercel plan; `vercel.json` therefore declares no cron, because Vercel Hobby rejects deployments whose cron runs more than once a day. On Pro, Vercel Cron may be used instead (add `"crons": [{ "path": "/api/internal/jobs/run", "schedule": "* * * * *" }]`); GET is accepted because Vercel Cron uses GET. Results CSV export is synchronous and streamed in keyset pages with a 20,000-row cap.
- **Alternatives:** Managed queue (no current need); a job-based export (one exam is small).
- **Consequences:** Hobby-plan cron (daily) is insufficient. Runtime deadline checks and lazy finalisation keep correctness when jobs are delayed, but leaderboards stay PROVISIONAL until reconciliation runs.

## ADR-008 UI components and rendering
- **Decision:** Tailwind and a small in-repo component set on native elements (radio inputs, `<dialog>`, `<fieldset>`), following shadcn conventions without the Radix runtime. KaTeX renders math with `trust:false` and no macros; all other text is React text. Answer radios are native inputs stretched transparently over the option card (full-size target, native keyboard and AT behaviour). `ClientForm` uses `method="post"` and disables its controls until hydration.
- **Alternatives:** shadcn/ui + Radix (more dependencies for no current need).
- **Consequences:** Accessibility rests on native semantics plus axe checks. More complex widgets would need a vetted library.

## ADR-009 Cloudinary as a media store
- **Context:** The owner chose Cloudinary (free plan) for images. Beta uses one Neon database from both the developer's machine and Vercel, so image files must be in a shared cloud store too.
- **Decision:** A third `MediaStore` adapter selected by `MEDIA_STORE=cloudinary`, using the official `cloudinary` SDK 2.11.0 (MIT). Images are uploaded with the `authenticated` delivery type, so every read needs a signed URL. Signed URLs do not expire, so the server generates and fetches them itself and never sends them to a browser; delivery stays behind `/api/v1/media/{id}` with the same authorisation (question images only for admins and students with an attempt that uses them). Upload validation (magic bytes, size, dimensions, generated IDs) is unchanged and runs before the upload. Credentials (`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`) are validated in `env.ts`. `MEDIA_STORE=local` is refused with a non-local database.
- **Alternatives:** Public Cloudinary URLs or client-side delivery (rejected: would expose unreleased question images); Cloudinary token-based access (premium feature); Vercel Blob (kept as `MEDIA_STORE=vercel-blob`); S3-compatible storage (another adapter if ever needed).
- **Consequences:** Each image view is a server fetch from Cloudinary, which uses Vercel function time and bandwidth plus Cloudinary bandwidth credits; acceptable for beta, to be measured before a large exam. Cloudinary transformations (resizing, formats) are not used. Switching stores later needs copying the objects under the same keys; database records do not change.

## ADR-010 Image URLs in question CSVs (import-time copy)
- **Context:** The owner wants question images referenced by URL in the CSV instead of copying media IDs. Serving third-party URLs to students would leak unreleased questions, let a published exam change, depend on other websites during exams, send students' IPs to third parties and break the CSP. A server-side fetch of admin-supplied URLs is an SSRF vector, which the security rules ruled out ("no URL fetch").
- **Decision:** Owner-approved exception. During CSV upload and revalidation, each distinct https image URL is downloaded once by `src/server/media/remote-image.ts`, checked like an upload (magic bytes, size, dimensions) and stored as a private `QUESTION_IMAGE`; the cell is replaced by the new media ID, so staging, preview, commit and delivery are unchanged. Off unless `MEDIA_URL_IMPORT_HOSTS` lists hosts (validated in `env.ts`). Safeguards: host allowlist (exact or `*.` subdomains), https/443 only, no credentials, public addresses only with connect-time pinning, ≤3 redirects re-checked, 8 s and `MEDIA_MAX_BYTES` limits, ≤30 distinct URLs per step with 4 in parallel (import routes allow 120 s). Downloads run outside database transactions. The source URL is recorded in the `media.uploaded` audit event.
- **Alternatives:** Hotlinking (rejected, see context); any-host fetch (rejected: SSRF surface); bulk upload with file-name references (safest; still possible later); ZIP packages (4.5 MB Vercel request cap).
- **Consequences:** Turning it off is configuration only (clear `MEDIA_URL_IMPORT_HOSTS`); already imported images stay. An image that is public at its source stays public there: for ranked exams, use private sources or remove the public link after importing. URL-imported images have no alt text; image-only questions/options need it added under Media before publishing.

## ADR-011 Image file names in question CSVs, with an images ZIP
- **Context:** Question papers are prepared as a CSV plus an images folder, with cells such as `images/parallelogram.png`. Copying media IDs by hand is slow and error-prone; the owner wants to upload the images as one ZIP.
- **Decision:** On the import page the admin may add an images ZIP next to the CSV. The **browser** reads the ZIP (`fflate` 0.8.3, MIT, no dependencies; `unzipSync` on the main thread, because the CSP does not allow blob: workers) and uploads each PNG/JPEG/WebP through the normal media upload, three at a time, then sends the CSV with a `{ file name → media ID }` map. Image cells that name a file are matched by file name only (folders ignored, case-insensitive, cleaned like stored names): first against the images uploaded with this CSV, otherwise against a question image in the Media library with that exact name, only when exactly one exists. Unmatched or ambiguous names are reported per cell. Identical re-uploads (same kind and SHA-256) reuse the existing media record.
- **Alternatives:** Server-side ZIP upload (rejected: Vercel's 4.5 MB request limit caps a paper's images, and parsing archives on the server adds zip-bomb and path-traversal surface); copying media IDs (still supported); image URLs (ADR-010).
- **Consequences:** The server never parses archives; every image still passes the server's magic-byte, size and dimension checks; the map from the browser is only a hint, because validation checks that each ID is an existing question image. Browser-side limits: 100 MB ZIP, 300 images, 200 MB of images, per-image upload limit checked before decompression; duplicate names in different folders are refused. Images from a ZIP have no alt text; image-only questions/options need it added under Media.

## ADR-012 Deleting versus archiving
- **Context:** The admin side needed housekeeping (remove mistakes, duplicates and unused items) without ever breaking exam history, rankings or audit trails.
- **Decision:** Hard delete only what nothing depends on; archive everything that has history.
  - **Images:** deleted only when no question version (any version, so published exams keep working), teacher photo or exam cover uses them. Rows are locked and usage re-checked in the delete transaction; question saves take a share lock on the images they reference (question image IDs have no foreign key). The stored file is removed after the commit; a failed removal leaves an unreachable object and is logged.
  - **Draft exams:** deleted only if never published and without attempts (with their import jobs; bank questions stay). Published or previously published exams are archived instead.
  - **Questions:** archived and restored, never deleted (versions are referenced by published exams).
  - **Students and admins:** disabled (and students pseudonymised), never deleted (C6).
  - Bulk actions use the same rules, report skipped items with reasons, and write one audit event per affected record.
- **Alternatives:** Soft delete with a trash bin (more state everywhere; roadmap); cascading deletes (would destroy history).
- **Consequences:** Nothing a student has seen or been ranked on can disappear. Some items can only be hidden, which the UI explains next to the disabled action.
