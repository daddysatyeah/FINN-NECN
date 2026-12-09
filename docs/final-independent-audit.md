# Final independent release audit

Baseline: `daac99dc0c1fb9f31c0890726cee4faeb5b37b2f`, branch `codex/final-completion`. No live release, role designation, credential rotation, deletion or paid resource is authorized by this audit.

## Reproduced corrections

1. **Worker startup stop race.** The supervisor could send its stop message before the child registered its lifecycle listener. A real subprocess regression failed on the baseline: the child printed `work-started` after the parent had requested stop during boot. The correction uses a child-ready/parent-run-or-stop acknowledgment, bounded to ten seconds. All three workers await it before acquiring queue work. Direct CLI workers require no IPC acknowledgment. An interrupted optional matching retry initialization also checks the stop state before requeueing. No model, acceptance gate, role, job budget or memory assertion is changed.
2. **Stale/ambiguous setup documentation.** The portable guide still said the candidate was uncommitted and Linux was unverified. Both contradicted the actual pushed baseline and successful native CI. The generic setup guide also failed to distinguish non-Render proxy configuration from Render's required unset proxy key. The README's pending HTTPS/Turnstile wording omitted the actual Phase A hosted evidence. Guides now point to the existing event configuration, warn against rerunning bootstrap on configured databases, distinguish the Render ingress path and preserve exact hosted/physical limits. No external settings were changed.

Before the fix, the startup regression failed. After the fix, all 15 focused portable/Phase B tests passed, with lint/typecheck passing. Broader candidate CI is required before the correction is considered published and verified.

**Final correction verified:** code commit `34977796f7fd4583f108bdf40d6f5f166c9c0a9d` passed [quality CI 48228573753](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48228573753) and [native CI 48228573708](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48228573708). All 11 native portable tests passed, including startup cancellation and direct CLI compatibility. The unchanged capped inference measured RSS **471,416,832 bytes** and cgroup peak **383,111,168 bytes**, below 512,000,000 bytes at 0.1 CPU. Load 16,793 ms, first text/image 29,999 ms and warm image 10,202 ms are one sample, not an optimization claim. Eight focused local browser route/network/motion checks also passed. App source, dependencies, model/processing and acceptance assertions are unchanged from the requested baseline.

The full quality run passed **129 server tests / 1 absent-model skip** and **65 browser tests / 4 explicit skips**. The model check passed in native CI. Browser skips remain the three restricted-portrait cases and the opt-in external Turnstile case. Typecheck, lint, build and reachable-history pattern scan passed. Existing private Windows portrait and real hosted Phase A evidence remain separate from these CI results.

No further independently reproducible issue was found in the documented scope. The live deployment and external settings were not changed. The baseline and both preservation stashes remain, all 12 protected hashes match, and the event-laptop/hosted/physical prerequisites remain explicitly deferred. This audit does not confer production readiness on those unverified gates.

## Audit coverage and limits

| Area | Evidence/check |
| --- | --- |
| Routes/buttons/layout | Preserved the baseline comprehensive suite: 68 local Chromium passes and the 65-pass public CI suite, with explicit private-artwork/external-Turnstile skips. Fifteen routes at 320/375/768/1280 and the existing homepage sizes, keyboard, zoom, motion, touch-cancel and gallery/recovery tests are covered. No client source or approved visual design was changed by this correction. |
| Silent errors/races | Reproduced startup cancellation rather than speculating. Existing timeout/reconciliation, QR coalescing, competing claim, transactional publication, session renewal/logout and review-outage tests remain. |
| Authentication/provider/database failures | Preserved real Phase A Google, database/TLS, Turnstile, Cloudinary and Groq evidence. Focused tests exercised rejected configuration, unauthorized/expired review, honest database 503 and recovery, connection-process retry/cancellation and cross-account denial. No new real consent or hosted private write is claimed. |
| AI/worker | Same SigLIP and previous passing unchanged Linux cap retained. Genuine inference/persistence evidence is preserved. The startup correction is covered by real child processes; unsupported or failed AI remains honestly unavailable. No acceptance scores are invented; automatic alerts and public photo search remain disabled. |
| Security | Fresh npm audit returned zero vulnerabilities. Reachable-history credential-pattern scan passed. Explicit allowlists, no private portraits/credentials/records, trusted ingress and approved role boundaries remain. Pattern scans are not a universal security certification. |
| Performance/compatibility | No client source/dependency changes; prior startup/CLS/frame and native memory evidence remains applicable to that measured scope. Startup adds one local IPC acknowledgment, not an extra provider request. Candidate CI must verify Node/Linux compatibility. No speculative optimization was introduced. |
| ZIP | Baseline RC1 outer SHA256 matched `d09097ed301821c538006cabef393ceccbd145f1578b070d98d0d34130c88979`. It is retained, not overwritten, and predates this worker correction. A new audited transfer archive will include the corrected source and event guide, with independent file-hash validation. Actual event-laptop execution remains pending. |
| Git/docs | Working branch started exactly at the supplied baseline. Remote main/deployment histories are preserved. Corrections are committed/pushed only to the candidate branch after review/scans. Stale setup statements were corrected; [event-day instructions](event-day.md) distinguish genuine functionality, missing authority and physical verification. |

## Handover

The [event-day guide](event-day.md) contains the startup checklist, full genuine demonstration sequence, emergency actions, rollback limits and consolidated owner-presence tasks. The [previous final report](final-completion.md) retains the detailed provider, failed AI-acceptance, degraded QR, policy and hosted limitations. Do not interpret a local test session, mock push transport, idle worker exit or a future deployment instruction as a live successful demonstration.

No additional reproducible client/layout/provider bug has been established by this audit. External gates remain deferred, not bypassed. The final audit checkpoint will record actual regression/CI results and archive identity in `PHASE_STATUS.md` and the local handover receipt.
