# Test report

Last full run: **21 Nov 2026**, Windows 11 laptop, Node 24.14.0, embedded PostgreSQL 18.7 (UTF-8, server TimeZone Asia/Colombo, database default UTC by migration), Chromium 1255 (Playwright 1.65.1). Every result below was actually executed. Anything not executed is marked **NOT RUN**.

## Results

| Command | Result |
|---|---|
| `npm run check:encoding` | PASS (all files valid UTF-8, no mojibake) |
| `npm run lint` | PASS (0 problems, `--max-warnings=0`) |
| `npm run typecheck` | PASS |
| `npm test` (unit) | **PASS: 141/141** in 9 files (dictionary parity and content-language detection, grading, CSV, timing/ranking/release, sync queue, OpenAPI contract, media storage configuration, image-URL import guards, image file names and the images-ZIP reader) |
| `npm run test:integration` (real PostgreSQL `epapere_test`) | **PASS: 79/79** in 7 files (attempts, ranking/import/regrade/export, security over HTTP handlers, query plans, session settings, timezone) |
| `npx prisma migrate deploy` on an empty database | PASS (integration global setup resets and migrates every run; dev and E2E databases also migrated) |
| `npm audit --omit=dev --audit-level=high` | PASS (0 vulnerabilities after overrides; see security.md) |
| `gitleaks git --config .gitleaks.toml .` (8.24.3, full history) | PASS (2 commits, no leaks; the only default-rule finding is the allowlisted E2E placeholder) |
| `npm run build` | PASS |
| `npm run test:e2e` (Playwright, desktop Chromium + Pixel 5) | **PASS: 13/13** (student pages fully in Sinhala and fully in English, content excepted; admin housekeeping with axe on Media, Students, Question bank and Administrators; images ZIP import in a real browser under the CSP; full admin→student flow; axe A/AA light and dark on four student screens, two viewports; keyboard; offline recovery). Re-run after the teal UI redesign |
| `npm run admin:bootstrap` | PASS (creates the first admin; a second run is refused) |
| `npm run db:seed` (twice) | PASS (idempotent) |
| k6 smoke (5 scenarios, 20 users, local) + `load-verify.ts` | PASS (see load-test-report.md). **Not a capacity result** |

## Defects found by tests and fixed (not hidden)

| Defect | Found by | Fix |
|---|---|---|
| A non-UTC DB session shifted every `timestamptz` read via the pg adapter by +5:30, which would corrupt deadlines | integration tests (all starts reported CLOSED) | migration sets database timezone UTC; regression test `tz-probe.test.ts` |
| Admin password reset revoked the session but the client then could not continue with the rotated cookie | security test | forward Better Auth's Set-Cookie on password change |
| CSV option errors were not mapped to their column | unit test | numeric path segments mapped |
| Answer timestamps used a second clock read instead of the admitted receipt time | race test | `updated_at` = the time read under the lock |
| Exam forms submitted natively before hydration (lost input; password could reach the URL) | E2E on a slow first load | `ClientForm`: POST method, disabled until hydrated |
| The answer radio was a 1 px `sr-only` element (not clickable as a target) | E2E | native radio stretched over the option card |
| Client aborts were logged as database failures | E2E server log | classified separately |
| `effect` and nested `zod` high advisories | npm audit | `overrides` to patched versions |
| k6 harness: cookie reset per iteration; reader VUs beyond the account count | k6 smoke | `noCookiesReset`; modulo accounts |
| **Race in concurrent ranked starts**: a request losing the insert race counted the winner's new attempt as "already used" and returned NO_ATTEMPTS_REMAINING instead of resuming (double-click / two tabs) | first GitHub Actions run (`attempts.test.ts`); not reproducible on the dev laptop in 30 local rounds | count only voided official attempts; the test now runs 10 rounds × 20 concurrent starts and asserts no request fails |
| Same race in **practice exams with a max-attempts limit** (the winner's new in-progress attempt was counted towards the limit) | code review after the ranked fix | count only finalised practice attempts; new test: maxAttempts=1, 10 rounds × 20 concurrent starts, none fails |
| gitleaks-action cannot scan a repository's first push (`<root>^` does not exist) | first GitHub Actions run | pinned, checksum-verified gitleaks CLI scanning full history; `.gitleaks.toml` allowlists only the two documented E2E placeholder literals (verified: realistic secrets are still detected) |
| Teal redesign: phone language toggle showed "EN" while its accessible name was "Language: English" (WCAG 2.5.3 label-in-name) | axe in E2E (`label-content-name-mismatch`, both themes) | visible full language name; accessible name built from visible text plus a screen-reader-only prefix |
| Unlayered global CSS (fieldset reset, `:focus-visible` radius, `img` height) overrode Tailwind's layered utilities, dropping form margins and squaring focused rounded controls | screenshot review of the redesign | element defaults moved into `@layer base` |
| Database pool waited only 5 s for a connection; the first request after the free Neon compute had suspended failed ("Connection terminated due to connection timeout", seen in `npm run db:seed`) | owner's run against Neon | `connectionTimeoutMillis` 15 s in `src/server/db.ts` (Neon recommends 10–15 s) |
| Demo students on a cloud database had no known password: the seed creates students once and never changes existing passwords, and `dev:credentials` is local-only by design | beta setup | `npm run dev:reset-demo-passwords`: demo accounts only, refuses production and passwords under 8 characters, signs out, clears the failed-sign-in counter, audits, never prints the password. Verified on the local database (18 checks) |
| Prisma's native schema engine could not connect to Neon from the developer's Windows machine (P1001 after the timeout) while Node connected | owner's `prisma migrate deploy` | `npm run db:migrate:node` (Node driver, Prisma's advisory lock and bookkeeping format); verified against real Prisma on local databases: `migrate status` up to date, schemas identical. Applied to the beta database: 3 migrations, 27 tables. Root cause not found; on 1 Dec 2026 the engine connected again with every `sslmode`, so it was probably network-side |
| `pg` warned on every start that `sslmode=require` will mean encrypt-only (no certificate check) in its next major version; the Next.js dev overlay shows it as a "Console Error" | owner's dev server | Connection strings use `sslmode=verify-full` (today's behaviour, explicit). Verified against Neon: TLS 1.3, certificate verified, identity mismatch refused, no warning; Prisma CLI (`migrate status`, `generate`) accepts it |
| `cross-spawn` 7.0.6 command-injection advisory on Windows (GHSA-ghv9-86vm-4v8m, critical), reached in production dependencies via `@vercel/blob` → `execa` and `prisma` → `foreground-child` | `npm audit --omit=dev` | `npm audit fix`: lockfile-only update to 7.1.2 (same major, maintainer satazor); 0 vulnerabilities |
| Upload file names lost Sinhala vowel signs and ZWJ (`ත්‍රිකෝණය.png` stored as `තරකණය.png`), so different Sinhala names could collapse into one and match the wrong image | unit test written for CSV file-name matching | `cleanFileName` keeps combining marks (\p{M}) and ZWJ/ZWNJ, NFC-normalised; names stay display-only and storage keys stay generated IDs. Names stored before the fix keep their old form |
| Committing a 64-question CSV to the Neon beta database failed with "Something went wrong" and added nothing: one INSERT per row (~5 round trips per question, ~0.36 s each) exceeded the 30 s commit transaction, and the browser's 20 s default request timeout gave up first with a generic message | owner's import of a 64-question paper | Bulk inserts (`insertNewQuestions`: questions, versions, options and draft items in 4 statements whatever the row count). Client timeouts above server limits (commit 60 s; upload/revalidate 130 s for image URLs). The import page explains a timeout and that nothing was half-saved. Verified: 64-row stage + commit through a proxy adding 365 ms per round trip: stage 2.7 s, commit 5.5 s, order/stems/options/keys correct |
| Sign-in reported every failure (database down, timeouts, session errors) as "The ID or password is incorrect" and counted it against the account | code review (owner's beta) | only Better Auth credential errors (401/422, invalid username or password, disabled account) give the generic 401 and count; other failures surface as 503 `TEMPORARY_FAILURE` and are logged. Same fix for "current password is incorrect" in password change. Integration test: forced infrastructure error → 503, counter unchanged; disabled account with the right password → generic 401 |
| Every image appeared twice in the beta Media library (15 identical pairs) | read-only check of the beta database | the reuse code was correct; the server that handled both uploads ran code from before it. New integration test uploads identical bytes twice **through the HTTP route** and gets one record. The 15 unused copies can now be deleted from the Media page |
| Media table had two links per row to the same page (thumbnail and name), a duplicate tab stop for keyboard and screen-reader users | new E2E (strict locator) | thumbnail link removed from the tab order and accessibility tree; the name link remains |
| No way to delete unused images, delete abandoned drafts, archive questions, act on many students, or manage administrators outside the CLI | owner's review against real-world systems | Priority 1 admin features (ADR-012): media library with usage, filters, details, multi-upload and safe bulk delete; draft exam delete; question archive/restore; bulk student actions incl. "all matching the filter"; administrator accounts page. 15 integration tests + 3 E2E |
| Student portal localisation: tab titles always English; the password page showed English server messages in Sinhala mode; the error page always showed both languages; exam content had no `lang`, so screen readers read English questions with a Sinhala voice; the demo exam instructions were one sentence mixing English and Sinhala | owner's report + browser audit of every student page in both languages | titles from the dictionary (localised app name); password rules checked in the browser and every message from the dictionary; error page reads the language cookie; `contentLang` marks content (shown as written); demo instructions in Sinhala only (the seed corrects existing demo exams). Interface text on all other student pages was already correct in both languages |
| Publishing a 64- or 100-question exam on the Neon beta database failed with "Temporary problem": one INSERT per question slot ran one after another inside the publish transaction (~0.38 s each to Neon in us-east-2), exceeding its 10 s limit; nothing was saved | owner's publish attempt | question slots inserted in one statement (app-generated IDs); publish transaction limit 30 s; browser waits 60 s. Verified: 100-question publish through a proxy adding 382 ms per round trip takes 8.5 s (was about 38 s); slot order, one correct key per slot and totals correct |

## NOT RUN (and why)

| Item | Reason | Needed to run |
|---|---|---|
| GitHub Actions CI, CodeQL (full green run) | first run found two defects (above); re-run pending after the fix | check the Actions tab after the push |
| Capacity tests at 5,000 students | no staging infrastructure or external load generator | see load-test-report.md |
| k6 `exam_session` (60 min) and `expiry` smoke | time; planned on staging | staging run |
| Firefox/Safari/real Android devices | only Chromium installed | Playwright WebKit/Firefox + device lab |
| Manual screen-reader passes (NVDA, TalkBack, VoiceOver) | manual | accessibility-report.md checklist |
| axe on the remaining admin pages (exams, results, settings, import), result and leaderboard pages | not yet scripted | extend `admin-housekeeping.spec.ts` / `mobile-a11y.spec.ts` |
| Backup restore drill | needs Neon | operations.md |
| Vercel/Neon/Blob deployment checks (TLS, pooler behaviour, job scheduler, Blob private reads) | no credentials | deployment.md |
| Images ZIP import on Vercel with Cloudinary (browser → media upload → Cloudinary → preview) | verified locally with the local media store (E2E); not yet on the deployment | import the paper CSV with its images ZIP on the deployed site |
| Image-URL import end to end on Vercel with Cloudinary (real allowlisted website → private Cloudinary copy → student view) | needs `MEDIA_URL_IMPORT_HOSTS` on the deployment; covered locally by unit + integration tests and a live downloader check (real downloads from 3 hosts; 127.0.0.1-resolving host, non-allowlisted redirect and oversize refused) | import a CSV with one image URL on the deployed site |
| Cloudinary adapter against a real account (upload as `authenticated`, signed server-side read, unsigned URL refused) | no credentials; unit tests cover only configuration validation and key mapping | deployment.md section 7, step 7 (upload an image under Media and see its thumbnail) |
| Job lease crash/takeover under real process kill | lease logic implemented; only retry/recovery paths tested | add a test that expires a lease mid-run |

## How to reproduce

```bash
npm run db:local:start   # keep running
npm run check:encoding && npm run lint && npm run typecheck
npm test
npm run test:integration
npm run build && npm run test:e2e
npm audit --omit=dev --audit-level=high
```
