# Phase B functionality and AI review

Status is **PARTIALLY VERIFIED**. The current live site remains on `01476643d1179c357cd47fa39077b50ca986ccd2`, deployment `dep-dcbrdidg1s2s73ago8kg`. Phase A evidence and all uncommitted Batch 01 changes are preserved. Additional spending is ₹0. Phase C has not started.

## 1. Native SigLIP memory

The prior Linux run failed the unchanged process-RSS assertion at **526,737,408 bytes** against **512,000,000 bytes**. Its cgroup peak was **435,838,976 bytes**, so the evidence is an RSS acceptance failure rather than a recorded container OOM. Both assertions remain intact in `scripts/check-render-siglip.mjs`.

The candidate uses the same pinned quantized SigLIP weights, tokenizer, image dimensions, preprocessing, inference operations, matching policy and thresholds. ONNX Runtime weight prepacking and retained CPU arenas were investigated. Disabling prepacking alone measured 430,522,368 bytes on Windows. With the CPU arena also disabled, the controlled Windows comparison changed from **433,324,032** to **414,019,584 bytes**, a reduction of 19,304,448 bytes. All three compared 768-element text/image vectors were identical, with maximum absolute difference **0**. Extracted item attributes and structural evidence also matched. This comparison is one controlled object example and does not establish broad matching accuracy.

The unchanged co-resident web/inference check subsequently passed on Windows with peak RSS **406,528,000 bytes**, load **4,911 ms**, first text/image **5,650 ms**, and warm image **822 ms**. These runs are separate samples with different work, so their timings are not a performance benchmark.

The actual native job pipeline passed text-only, photo-only and combined candidate persistence in disposable PostgreSQL. The owner Match Inspector returned genuine evidence and denied another account. Automatic match alerts remain disabled, and the previous failed accuracy gates are preserved.

**NOT VERIFIED — Linux candidate.** Docker is absent and WSL is not installed on this workstation. The existing GitHub workflow requires a reviewed committed candidate to test the new source. No public push or deployment was performed to obtain a result. The Linux failure remains the accepted hosted evidence until that unchanged capped workflow passes. The user's later event-laptop direction supersedes reliance on this workstation: a portable Windows x64 worker is now prepared and clean-install tested below. No model was downloaded or replaced.

Sources for the allocation options are the [ONNX Runtime session API](https://onnxruntime.ai/docs/api/js/interfaces/InferenceSession.SessionOptions.html) and [Microsoft configuration keys](https://github.com/microsoft/onnxruntime/blob/main/include/onnxruntime/core/session/onnxruntime_session_options_config_keys.h). No output approximation or new quantization was enabled.

## 2. QR download correction

Phase A reproduced three identical overlapping Compact requests returning **200, 200, 503**, followed by **200** on sequential retry. The application counted preview, PNG and SVG requests as independent renders. The existing cap of two active renders could therefore reject a normal overlapping download. Decoder failures also map to a generic 503, so this explains the reproduced capacity failure without proving the cause of every historical 503.

The candidate shares an in-flight render only for the same owner, tag, opaque scan code, colour and style. At most two distinct renders remain active. Every request still authenticates, checks ownership, consumes its per-user request budget and rechecks revocation after rendering. Work is removed from memory on completion or failure. No persistent artwork cache was added, and both decoders still verify the exact payload.

The new regression made four overlapping preview/download requests and an unauthorized request. Results were **200, 200, 200, 200, 404**. The downloaded PNG passed jsQR and ZXing with the exact tag URL. Existing export and revocation suites also passed. Different tag renders can still be rejected when the distinct-work cap is exhausted, and strict decoder rejection remains a safe error.

## 3. Moderation and private review

Actual native moderation inference passed **3/3 synthetic screen cues** and **0/4 item false cues**. All seven reports stayed held. An absence of an AI warning never clears a photo or proves ownership. These examples are synthetic and do not establish campus-wide safety accuracy.

The existing application workflow passed held Lost and Found submissions, designated review, audited approval, transactional publication, poster QR scanning, private claim evidence, ownership challenge, single-use code and mutual handover through separate local browser identities. These were isolated actual application/database operations with synthetic object photos. They are not real campus recoveries or hosted multi-account evidence. Tests exercised rollback, duplicates, competing claims, disputed ownership, expired reviewer grants and self-review denial.

A new `server/reviewer.ts` entry point makes the existing private review interface launchable outside the test harness. It binds only to **127.0.0.1:4247**, rejects Render execution, requires the exact finn-public Supabase project and a separate `finn_public_review_login` connection, validates TLS through the supplied CA and requires the reviewer database role. Existing authenticated identity, unexpired reviewer designation and case ownership rules still govern every decision. The ordinary public runtime login is rejected. The entry point creates no accounts or grants.

The user authorized local preparation and explicitly deferred reviewer designation. Accordingly, **no reviewer privilege, new database login or production clearance was granted**. Operational hosted review remains blocked by an approved reviewer identity, a separately reviewed dedicated-login grant and private credentials. A loopback OAuth return URL must also be approved and configured before real Google login on the private origin. The public review route remains unavailable.

The new `scripts/local-worker.mjs` launcher rejects staging connection strings and unsupported modes before starting a worker. It supports the existing matching, moderation and push programs, each with optional `--once`. No unattended service or scheduled task was installed.

## 4. Web Push

A VAPID pair was generated once under the user-restricted directory `%LOCALAPPDATA%/FINN/phase-b-private`, outside Git. The public key, private key and HTTPS subject were saved on the existing Render service using **merge / save without deploying**. A later key-name audit confirmed all three names. The current process has not activated those saved settings.

Private worker configuration templates are ready in that directory. Database and media credentials remain empty for private user entry. No credential appears in this report, source files or command arguments.

**NOT VERIFIED — real browser delivery.** Automatic approval review rejected starting the proposed isolated local push helper and reported only `blocked by policy`. No alternate path was used to bypass that rejection. Existing server tests verify private recipient isolation, outbox deduplication, expiry, unsubscribe, encrypted request creation and failure handling. Existing browser tests explicitly simulate PushManager; they are not delivery proof.

Render's [Free service documentation](https://render.com/docs/free) excludes Free background-worker services and documents idle suspension. Therefore continuous matching, moderation and push processing need an existing authorized computer or another verified free execution host. A local worker is prepared, not running. Activating the saved web-service settings requires a later approved deployment or restart. Real opt-in subscription, receipt and unsubscribe tests on desktop and physical phones remain pending. No push notification was sent by this phase.

## 5. Functionality and Phase A gaps

- **PASS locally.** Lost, photo-only Lost, Found, upload retry, uncertain-save reconciliation, publication gates, posters, claims, hidden ownership answers, custody review, disputes, handover codes, mutual recovery, public recovered status and transaction rollback.
- **PASS locally.** FINN Tag creation and revocation, exact QR payloads, consented seven-day Campus Heroes, genuine recovery counters, saved male/female avatar identity, Hero card exports/revocation, native-share fallback and PWA cache exclusion for sensitive requests.
- **PASS — new real provider check.** A unique unlinked test photograph was uploaded to the existing configured Cloudinary resource. Signed download matched the bytes. Unsigned authenticated delivery returned **401**, and unsigned public upload delivery returned **404**. The new test object was deleted and a subsequent signed read failed. No existing media or database record was changed. This validates the tested provider resource, without a literal comparison of private local and Render credential values. Existing account erasure/backup-retention policies were not activated.
- **PRESERVED.** Phase A real Google consent, profile persistence, production Managed Turnstile, held Found upload/readback, withdrawal and logout evidence. They were not rerun unnecessarily. Hosted Lost-to-recovery across distinct Google accounts remains unverified.
- **NOT VERIFIED anew on hosted data.** Long session expiry, old-token replay and complete retention/backup erasure. Disposable expiry and session-replay tests passed. Migration 0022 remains deferred.
- **PRESERVED.** Approved homepage, pure white canvas, Dynamic Bar, typography, two restricted graduation avatars and magnetic/liquid interactions. Restricted artwork is outside public builds.

## 6. Verification results

| Check | Actual result |
| --- | --- |
| Build, typecheck and lint | PASS; lint/typecheck repeated after adding the local entry points. Existing React Router directive warning persists. |
| Comprehensive server run | **114 passed**. The later local-launcher and reviewer checks passed in the focused suite below. |
| Focused Phase B suite | **3 passed**: worker isolation, reviewer startup isolation and shared QR render authorization/decoding. |
| Comprehensive Chromium run | **59 passed, 1 skipped** across all 60 discovered cases. |
| Skipped browser case | External loopback Cloudflare test-widget case requires explicit `FINN_VERIFY_PREVIEW_TURNSTILE=1`. Real hosted Managed verification evidence from Phase A is retained. |
| Genuine matching inference | PASS on cached native model and disposable database for all three input modes; owner-only inspector and alerts-off checks passed. |
| Genuine moderation inference | PASS for the seven disclosed synthetic examples; all remained held. |
| Windows cap check | PASS at 406,528,000 bytes, unchanged 512,000,000-byte assertion. |
| Linux capped candidate run | NOT RUN; previous failed evidence retained. |
| Actual push delivery | NOT VERIFIED. |
| Protected files | All **12** recorded hashes matched. |

Ignored evidence is under `test-results/phase-b` and existing test screenshot directories. Memory vectors and comparisons, Cloudinary results and prior QR findings contain no credentials. Browser tests use Chromium emulation and do not establish physical-camera, print, iOS installation or device-push results.

## 7. Files and review gates

New Phase B source changes are `server/app.ts`, `server/matching/model.ts`, `server/reviewer.ts`, `scripts/local-worker.mjs`, and `tests/phase-b.server.mjs`. This report and `PHASE_STATUS.md` record the evidence. Earlier Batch 01 modifications remain in the working tree. No dependency, lockfile, migration or approved screen design was changed.

Before Phase B can be fully accepted, the memory candidate needs the unchanged Linux CI run, reviewer identity/role/loopback OAuth setup needs approval, worker credentials need private entry, and real Web Push needs activation and permitted-device delivery evidence. The latest Render deployment is still `01476643`. There was no candidate commit, GitHub push, deployment, paid resource, model download or Phase C work.

## 8. Portable event runner — December 9 continuation

The user confirmed the other laptop is Windows x64. The original launcher, guide and test edits were preserved and completed. No cloud/provider research was repeated in this continuation. No always-on host was provisioned and the current computer is not required by the prepared runner.

A separate source directory received only allowlisted application/test source, lockfile, public certificate and the four regular pinned model files. No copied node_modules, `.env`, private keys, account data or restricted artwork. Fresh `npm ci --include=dev --no-audit --no-fund` installed 264 packages under Node 26.13.1/npm 11.20.0 with the existing CPU install setting `ONNXRUNTIME_NODE_INSTALL=skip`. No lockfile/dependency changes or install-script approval were needed. This is a clean dependency installation on the same Windows host, not a new VM or actual event-laptop test.

The runner now validates locked dependency versions/native imports, the approved CA hash and model sizes/hashes before processing. Push checks the actual VAPID pair. `--check` makes no provider request; `--probe` performs the existing TLS/restricted-role startup query and closes without draining jobs. The probe is prepared but has not been executed using destination credentials. A wrong model hash, missing dependency and wrong CA fail closed. The deliberately altered clean-copy files were restored and validated.

Continuous workers restart only three times at 5/15/30-second delays. Configuration failures and once mode do not retry. Ctrl+C uses parent-child IPC for graceful Windows shutdown with a 100-second maximum; existing job leases/budgets remain intact. The reviewer closes idle HTTP connections, bounds active shutdown to ten seconds and releases its port/pool. It can recover from temporary query failures without granting access or inventing successful decisions. Dedicated-login validation remains required, and startup grants no database privilege.

Actual verification:

| Check | Result |
| --- | --- |
| Clean build, typecheck, lint | PASS; existing React Router directive warning only |
| Pinned files | All four verified; no model download; invalid model/CA and missing dependency rejected |
| Unchanged co-resident memory check | PASS Windows, RSS 405,909,504 / 512,000,000 bytes; load 1,865 ms, first text/image 2,993 ms, warm image 814 ms |
| Genuine native job pipeline | PASS: text-only, photo-only and combined persistence, owner inspector, cross-account denial, alerts disabled |
| Portable runner tests | 7 PASS: preflight; bounded process restarts; retry exhaustion/once; shutdown; backoff cancellation; Windows IPC; private reviewer listener/authorization/outage/restart |
| Reviewer Chromium | PASS at 1440×900 and 390×844, no page exceptions/overflow; authorized fixture account and built real UI; no external provider request |
| Phase B clean regressions | 4 PASS including exact-payload dual-decoder QR concurrency and cross-account denial |
| Push/review regressions | 12 PASS; push transport expressly simulated |
| Public site read-only check | Health 200; push settings 200 but active public key absent |
| Protected files | 12 hashes matched original manifest |

Reviewer integration uses the actual HTTP entry point and database-backed disposable users/grants with an injected PGlite adapter. Database outage/recovery is injected at the adapter boundary; process retries use real child failures. These tests do not claim a real Supabase outage/reconnect, real Google reviewer consent or real push receipt. Screenshots are under the clean directory's `test-results/portable-runner`. The remaining actual destination TLS probe, credentials, reviewer designation/role/OAuth/Turnstile, push activation and receipt, Linux native cap and hosted multi-account recovery are blockers, not completed features.

Portable changes: `scripts/local-worker.mjs`, `scripts/local-reviewer.mjs`, `scripts/worker-supervisor.mjs`, `server/portable-config.ts`, `server/worker-lifecycle.ts`, the three existing worker entry points, `server/reviewer.ts`, `tests/phase-b.server.mjs`, `tests/portable-runner.server.mjs`, the public `certs/supabase-prod-ca-2021.crt`, this report, `docs/portable-workers.md` and `PHASE_STATUS.md`. Earlier application fixes remain preserved. No UI changes, hosted write, reviewer grant, migration, deployment, commit or push was made in this continuation. ₹0 additional spending.

Private transfer artifact: `%LOCALAPPDATA%/FINN/portable-verification/event-windows-x64.zip`, 164,809,299 bytes, SHA256 `f5c40ec6eb8eb266d42fbd5f94a2bb96b816b8e2b4e7beb24557ee05f2d48190`. Includes source/lockfile, built UI, public CA, setup guide, four pinned model files and an internal file-hash manifest. Excludes `.env`, credentials, private/restricted portraits, runtime data, node_modules and test outputs. Source tests are isolated synthetic verification code, not production records. This is a local transfer artifact, not a public release. Install locked dependencies on the destination and provide private settings separately. No process on this computer is needed once the destination is configured.
