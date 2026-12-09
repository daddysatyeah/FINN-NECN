# Final completion candidate — December 9, 2026

Later independent audit: [current audit evidence](final-independent-audit.md) and [event-day guide](event-day.md) supersede the earlier worker-startup/transfer instructions below. Use the audited transfer ZIP for the startup-stop correction; the RC1 ZIP remains an intact historical baseline. Earlier measurements and limitations are preserved here.

This is a release candidate, not a claim that every hosted or physical-device gate has passed. The master instruction authorizes independent engineering, commits and safe pushes. It defers private credential entry, Google consent, reviewer designation and physical presence. Private staging, existing records and the live Render deployment remain unchanged.

## B — Functionality and AI

| Capability | Evidence and current status |
| --- | --- |
| Render HTTPS | PASS from Phase A and subsequent read-only health checks. Deployment branch remains `codex/render-free`, automatic deployment off. Candidate branch is separate. |
| Supabase/TLS | PASS from approved hosted Phase A: restricted public-project login, profile/report persistence and authorization. Migrations remain through 0021. No staging access or new hosted writes in this continuation. |
| Google authentication | PASS from the owner's real hosted consent, profile onboarding, reload persistence and logout. No mocked identity is presented as Google evidence. Private reviewer Google consent remains pending. |
| Turnstile | PASS from real hosted Managed verification in Phase A, plus scoped local retry/hostname/draft tests. Interaction-only appearance and server verification remain. External loopback dummy test is explicitly opt-in. |
| Cloudinary | PASS for hosted upload in Phase A and the isolated provider check of signed read, unsigned denial, new-object deletion and subsequent denial. No existing media was deleted. |
| Groq Ask FINN | PASS from preserved real inference/provider evidence and current privacy/grounding/owner-only regression tests. No unnecessary live request batch was repeated. FAQ fallback remains. |
| Native SigLIP | PASS for the candidate's Linux capped workload and genuine disposable text/photo/combined pipeline. Failed accuracy acceptance evidence remains; automatic matching alerts and public gallery photo search remain disabled. |
| Moderation and review | PASS locally: genuine advisory inference, held photos, designated review, audit, transactional publication, appeals and disputes. Absence of an AI cue never clears a photo. Hosted reviewer designation and dedicated role are deferred. |
| Lost/Found/claims/recovery | PASS through actual isolated application operations, including photo-only loss, uploads, private evidence, ownership challenge, single-use code, competing claims and mutual handover. These are synthetic test transactions, not campus recoveries. Hosted multi-account full recovery remains pending. |
| QR | Corrected reproduced same-owner concurrent export 503 by sharing in-flight validation. Four overlapping authorized requests passed; cross-account denial and both exact-payload decoders passed. Two distinct render slots, rate budgets and revocation checks remain. Severe degradation and small exports can still fail; no physical print/camera guarantee. |
| Tags/Heroes/profile/sharing | Local suites verify owner management, scan privacy, publication-gated notices, revoked tags, recovery-only recognition, seven-day consent, avatar persistence, public fallback, exports and verification-link revocation. |
| Web Push | Queue/recipient/crypto/unsubscribe tests PASS with simulated transport. VAPID settings were previously saved without deployment. Read-only live settings still showed no active public key. Real receipt is NOT VERIFIED. |
| PWA | Install/standalone guidance, safe update, public asset caching and exclusion of private endpoints/writes PASS in Chromium emulation. Physical installation and device push remain pending. |

### Native inference result

[Linux run 48222540706](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48222540706) passed at candidate `f2754be`:

- Same pinned SigLIP revision, precision, tokenizer, processing, vectors and acceptance policy.
- Unchanged cap: **512,000,000 bytes**, no swap, **0.1 CPU**, offline inference container.
- Process RSS **467,283,968 bytes**; cgroup peak **376,639,488 bytes**.
- Previous failed process RSS **526,737,408 bytes** remains documented. CPU arenas and weight prepacking were the memory correction, not a smaller/replacement model or weaker assertion.
- Load **13,695 ms**, first text/image **31,496 ms**, warm image **5,300 ms**. This is asynchronous inference, not an instant result or a multi-worker capacity guarantee.

The security review subsequently found that official native ONNX Runtime builds enable optional telemetry. FINN now enforces `ORT_DISABLE_TELEMETRY=1` before native import, including portable dependency preflight. This follows [Microsoft's runtime privacy documentation](https://github.com/microsoft/onnxruntime/blob/main/docs/Privacy.md). A subprocess regression verifies the setting even when inherited configuration enables telemetry. No inference math or model setting is changed. The final Linux check must include this initialization change.

**Final initialization check PASS:** [native run 48224683345](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48224683345) on reconciled code candidate `54d5d9598e31ef4ca0ad322c59024ef860ba78bf` measured RSS **467,914,752 bytes** and cgroup peak **379,736,064 bytes**, with the same unchanged caps. Load was **20,196 ms**, first text/image **34,000 ms**, warm image **9,401 ms**. These separate samples are not claimed as a latency improvement. The earlier failed memory result and first correction result remain above. Runtime telemetry initialization warning was absent in this final offline run.

The portable runner verifies dependency versions/native imports, the approved CA and all model hashes; supports a read-only TLS/role probe; bounds restarts and supports Windows IPC shutdown. No dependency on the original computer's model junction or processes is required. See [portable setup](portable-workers.md). Actual event-laptop credential configuration and native execution remain unverified.

## C — UI and interaction

No approved layout, colour, type, avatar or animation was redesigned. Additional checks exercised fifteen routes at 320, 375, 768 and 1280 pixels; existing full tests include 390/1440 and homepage sizes through 820/1180. Root canvas is computed pure white, with no horizontal overflow or page exceptions. Desktop/mobile homepage and gallery captures were visually inspected. Populated gallery photos and recovered records in browser tests are isolated synthetic fixtures.

Existing motion tests verify large and small controls, fixed hit targets, monochrome secondary controls, cursor/touch origin liquid on the capsules, touch cancellation, keyboard focus, 200% zoom, reduced motion and the first-visit curtain. Dynamic Bar tests verify opt-in expansion, focus return and real local publication/tag/recovery events. Portrait tests use only the two private approved assets where available; public CI correctly skips private portrait checks and retains badge fallbacks.

The first draft of the new canvas assertion measured the transparent body instead of the painted root. It was corrected to inspect `html`; no CSS was changed to satisfy the test. A draft concurrency test also referenced a nonexistent endpoint and was corrected to use a real protected endpoint.

## D — Security and repository

Reviewed the request boundary, one-time OAuth state/PKCE and secure cookies, same-origin writes, restricted database transactions, private provider targets/media, reviewer role/actor checks, versioned recovery, push recipient scopes, support grounding and PWA cache allowlist. Existing tests cover malicious input, cross-account access, stale/replayed operations, disputed claims and private evidence. This is not an external penetration-test certification.

- npm audit: **0 vulnerabilities** at all severities for the locked installation.
- Explicit staged allowlists and credential-pattern scans of staged files/reachable Git history. Findings report paths/reasons only. Pattern scans cannot prove the absence of every possible secret or personal detail.
- No `.env`, private key, credential JSON, user data, restricted portrait, model weight, log or verification output is committed.
- GitHub Actions use read-only repository permission. Quality actions are pinned to observed official commit SHAs and checkout does not persist credentials.
- Production previously lacked SIGTERM request draining. The new handler closes idle connections, drains active requests, enforces a 25-second deadline and closes the database once. Focused tests verify completion and stalled termination.
- The original worktree, two preservation stashes and twelve protected verification files remain preserved. Candidate reconciliation must include both remote branch histories without resetting/rewriting either branch.

Session renewal source and disposable tests are present, but hosted migration **0022 remains deferred**. Do not configure the renewal key before its separately approved migration/grants. The existing bounded session/sign-in path remains operational. Real long-duration expiry/replay and coordinated account-erasure/backup expiry remain unverified.

## E — Performance

Existing Brotli route chunks, responsive/lazy photos, deferred service worker and native-free client delivery remain. No speculative homepage rewrite or model-quality reduction was made. In-flight QR sharing avoids redundant native artwork validation for overlapping exports.

Comparable local mobile probe settings: fresh browser context, cache disabled, 390×844, CPU slowdown 4, latency 100 ms, download 200,000 bytes/sec. Individual local samples varied: LCP about **1.3–1.65 seconds**, blocking **221–543 ms**, CLS **0**, frame p95 about **16.8–16.9 ms** and compressed startup JavaScript **78,507 bytes**. These are workstation emulation samples, not physical budget-Android or production guarantees. Timing variation with unchanged client code is not claimed as an optimization gain.

Twenty simultaneous local read requests completed with the expected public 200/private 401 statuses; the focused sample took **112 ms**. These were requests against disposable PostgreSQL, not twenty independently authenticated people or hosted capacity. Stronger production load claims are not made. Native latency, startup blocking on slower hardware and combined worker memory remain practical limitations.

The final focused request sample took **227 ms** with the same expected statuses. It is recorded as `requests: 20`, not a claim about twenty authenticated users. No client JavaScript was changed for these probes; timing differences are measurement variation.

## F — Verification and handover

Initial remote [quality run 48222540702](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48222540702) passed 124 server tests plus one absent-model preflight skip, and 58 browser tests plus four explicit skips (three private portrait cases and external loopback Turnstile). The pinned model preflight passed separately in native CI.

The subsequent Windows comprehensive run passed **127 server tests** and **68 browser tests with one explicit external Turnstile skip**. The later telemetry change passed its focused subprocess/worker tests; final remote regression must verify the final candidate. Existing React Router bundler directive and terminal colour warnings remain visible; no failures are suppressed.

**Final remote regression PASS:** [quality run 48224683350](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48224683350) verified reconciled code commit `54d5d9598e31ef4ca0ad322c59024ef860ba78bf`: build, typecheck, lint, full reachable-history pattern scan, **127 server passes / 1 absent-model skip** and **65 browser passes / 4 explicit skips**. Native CI ran the skipped model check successfully. The browser skips are the three private-portrait cases and opt-in external Turnstile check, not hidden failures. The current original deployment commit remains `01476643d1179c357cd47fa39077b50ca986ccd2`.

Candidate history now includes both remote main and deployment ancestors through a no-conflict merge. No source changes were introduced by that merge. Both remote branches remain at their previous heads, and both preservation stashes remain. All twelve original verification hashes matched after the complete run. Later handover/license-only commits do not change the verified application code.

The refreshed private transfer artifact is `%LOCALAPPDATA%/FINN/portable-verification/event-windows-x64-rc1.zip`. It contains the reviewed source/lockfile, built public UI, approved CA, pinned model files, model provenance/base license, instructions and file-hash manifest. It excludes credentials, private portraits, user records, logs, installed dependencies and Git metadata. The previous ZIP is retained as a historical checkpoint. The destination still requires Node, a locked dependency install and private settings. Model files remain outside Git and public builds. The final chat handover supplies the archive hash.

Ignored screenshots/measurements are in `test-results/final-readiness`, existing workflow screenshot folders and `test-results/portable-runner`. They are local verification artifacts, not public application data. Model and worker testing uses non-sensitive synthetic inputs and disposable databases. No paid resource, billing change or public deployment was performed.

### Human/external prerequisites

1. Configure the event Windows x64 laptop privately and run the documented `--check`, `--probe`, one-job and restart checks. Do not place its credentials in Git or chat.
2. Designate the authorized reviewer, approve the dedicated login/expiring grants and configure only the public project's loopback OAuth and real Managed Turnstile requirements. No self-registration privilege or public admin dashboard is introduced.
3. After the candidate is fully verified, separately activate the intended web settings/release and test genuine opted-in push receipt/unsubscribe. No mass test alerts. The current live deployment remains unchanged during this work.
4. Complete hosted multi-account publication, claims and recovery using consented non-sensitive belongings, plus actual phone, installed-PWA, camera and printed-tag tests.
5. Approve the operational policies below and establish a tested encrypted/restorable backup with the authorized custodian. No irreversible deletion or new schema migration is activated here.

### Policy decisions still requiring an owner

These are existing proposals, not approved rules or scheduled deletion jobs:

| Decision | Proposed details requiring approval |
| --- | --- |
| Review authority | Campus-authorized primary/backup reviewer and officer granting/revoking access; maximum seven-day renewable grant; no self-review. |
| Appeals/disputes | Seven-day appeal window, two-business-day acknowledgement; named authority for restrictions and a campus office for ownership escalation. Unresolved ownership stays pending; AI cannot decide it. |
| Retention | Unattached uploads 24 hours; rejected/withdrawn media and private evidence 30 days after closure/appeal window; open reports 90 days or 30 days after recovery, with notice/renewal; sanitize logs after 30 days, minimal decision audit after 90 days. Name hold authority. |
| Erasure/backups | Authenticated request, prompt access/link/tag revocation; proposed 30-day coordinated erasure and rolling encrypted backup expiry, reapply erasure records after restore; identify data/recovery-key custodian. |

The source policy proposals and previous failed matching/degraded-QR evidence are preserved. This handover does not transform deferred human decisions into successful production verification.

### Controlled release after the prerequisites

The candidate is on `codex/final-completion` in the existing `daddysatyeah/FINN-NECN` repository. Do not use the obsolete read-only seminar Dockerfile or create another repository/service. For a new event checkout, clone that branch into a new directory, then follow the portable guide. The ZIP is a source transfer, not an installed Node runtime or credential export.

When a live release is explicitly permitted, fetch/recheck remote heads and fast-forward the deployment branch only if its current head is still an ancestor of the verified candidate. Preserve any concurrent changes; never force push. Render currently has automatic deployment off, so a separately controlled deployment is required. Use the existing service and hostname; keep the verified Google callback and Managed Turnstile configuration. Do not enable the renewal key or apply 0022 as part of this release.

After activation, verify HTTPS/health, signed-out routes, real Google consent, authenticated non-sensitive reporting/review/recovery and genuine opted-in push receipt. Do not substitute the isolated test identities for these checks. A code rollback must preserve database compatibility and does not reverse media, provider settings, published activity or delivered notifications. No schema or retention change was introduced by this candidate.

All independently executable work in this scope is verified. Remaining gates require the owner's private input, designated authority, hosted activation or physical equipment. Phase 09.7 remains cancelled. No public deployment, billing enablement or additional spending occurred.
