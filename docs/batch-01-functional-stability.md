# Batch 01 functional stability

Review baseline is live commit `01476643d1179c357cd47fa39077b50ca986ccd2`, dated 8 December 2026. This is a local candidate for review. Additional spending was ₹0.

## Repository reconciliation

- PASS. `codex/render-free` was fast-forwarded to `01476643`. Local `main` was fast-forwarded to remote `7410eda`. Their remaining diff consists of Render deployment preparation and its evidence.
- PASS. Two tracked edits in the main checkout were preserved in a Git stash titled `Preserve existing main work before Batch 01 sync`. The abandoned runtime experiment was preserved separately in `Preserve abandoned runtime experiment before Batch 01 sync`. Neither stash was applied to the candidate.
- PASS. The original FINN workspace was preserved. All 12 protected verification file hashes matched the prior manifest. No runtime guard edit is part of this batch.

## Discovered issues and correction

1. FAIL on live Google authorization. Continue with Google reached the configured Supabase authorization service, which returned HTTP 400 with `Unsupported provider: provider is not enabled`. Browser console errors were absent on the inspected pages. Hosted callback, onboarding, persistence, logout and authenticated reporting remain BLOCKED. Provider configuration was not changed. Enabling Google on the deployment's Supabase project and completing consent with a designated test account is required before hosted verification can finish.
2. FIXED locally. A stalled Google-start request left its button disabled indefinitely. A new browser regression reproduced the failure before the correction. Google-start and logout now have 12-second request deadlines, profile saves have 30 seconds, and report saves have 60 seconds. Receipt lookups have 12 seconds. Existing catches restore retry/error states. Report timeouts preserve the existing submission key and uncertain-save receipt lookup, avoiding an invented success or a second report identity. Form values and security checks are unchanged. The stalled Google test passed after the correction.
3. OPEN. The initial concurrent browser run returned HTTP 503 for a Compact tag download. The sequential focused rerun passed the actual export and exact independent decode checks. The server bounds active tag renders and the UI exposes a retry on failure. The exact cause of the initial 503 is unconfirmed. The evidence does not establish a QR fix or concurrency reliability.

## Journey coverage

| Surface | Evidence and limit |
| --- | --- |
| Home, shell, dock and Dynamic Bar | Chromium navigation, keyboard, mobile touch, reduced motion and widths from 320 to 1440 px passed in the existing suite. |
| Profile, sign-in and logout | Local PostgreSQL tests passed PKCE binding, session expiry, profile persistence, cross-account denial and server session revocation. Browser onboarding failure/retry retained values. Real hosted sign-in is blocked as described above. |
| Lost and Found | Isolated app operations passed text and photo-only Lost, Found uploads, size/type validation, held states, draft isolation, failed-upload retry and uncertain-save recovery. Server tests verified actual database persistence and duplicate suppression. Local verification uses synthetic photos and test-only Turnstile/provider boundaries. |
| Gallery and details | Published-photo access, search/sorting, two/four columns, private claims and mutual recovery passed isolated tests. Live gallery correctly returned an empty list. Live populated details require isolated hosted reports after authentication is available. |
| Reports, notifications, settings and avatars | Existing browser tests cover owner data, tabs, permissions, consent and saved graduation selection. Guests receive sign-in states. |
| Campus Heroes and Hero cards | Local recognition requires mutual handover and consent. Live Campus Heroes and Impact display empty states. Card export and privacy controls are checked in the existing dedicated suite. |
| Help and moderation | Live Help rendered without console errors. Local browser/server tests cover FAQ, provider failure, authorized own status, appeals and restrictions. No new live inference was requested. |
| Tags and install/share | Existing tests cover creation, revocation, private notifications, export payloads, install guidance and service-worker privacy. See the unresolved QR 503 above. |
| Private review | Direct signed-out access returns 404 intentionally. Review authorization, decisions and transactional publication passed disposable database tests. |
| Invalid report/tag/route | Explicit unavailable/not-found states checked in the route sweep. SPA document HTTP 200 does not establish that the requested record exists. |

## Test evidence

- PASS. `npm run test:server`: 113 tests passed on disposable PGlite PostgreSQL. No hosted database writes or private staging access.
- Initial browser run: 46 passed, one QR download failure across 47 scenarios. It covered Phase 01, 02, 03, 05, 06, 07, 07.1, 09.3, 09.5, 09.6, avatars, Dynamic Bar and Turnstile retry cases.
- PASS after the correction. Focused Phase 02, Phase 03 and Dynamic Bar rerun: 14 passed. This includes the previously failing QR case and the new stalled-sign-in regression.
- PASS. Three new Batch 01 checks cover 19 route destinations at 390 and 1440 px, page exceptions, horizontal overflow and gallery network-failure retry. The first version of the route test incorrectly required HTML on the deliberately denied review endpoint. The corrected test explicitly verifies 403/404 there.
- PASS. Four final browser scenarios covered delegated magnetic/touch/reduced-motion controls, private Hero card consent and exports, and authorized photo submission, review, poster scanning, claim and mutual recovery through each participant's browser. Review workflow photographs were explicitly synthetic object illustrations. These checks used disposable local data.
- PASS. Build, typecheck, lint and diff whitespace checks. Vite emitted its existing React Router `use client` warning.
- Live HTTP route results are saved in ignored `test-results/batch-01/live-route-http.json`. All 18 ordinary SPA destinations returned HTML 200. The private review endpoint returned 404.
- Screenshots in ignored `test-results/batch-01` and `test-results/phase-03` show actual Chromium rendering with isolated data. Chromium emulation does not establish physical-device, camera, production Turnstile or hosted OAuth success.

## Remaining gates

Batch 01 is PARTIAL pending real hosted Google consent and isolated authenticated upload/report/readback/logout verification, and diagnosis of the initial QR 503. The live deployment is preserved. No candidate commit, push or deployment occurred.

Batch 02 is BLOCKED by the reported native inference peak RSS of **526,737,408 bytes** against the unchanged **512,000,000-byte** limit. This later failed result supersedes earlier success as evidence for the latest workflow. The memory test and model were not changed or rerun during Batch 01.
