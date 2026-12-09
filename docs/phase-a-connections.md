# Phase A connection integrity

Baseline is live Render commit `01476643d1179c357cd47fa39077b50ca986ccd2`. This audit preserves the uncommitted Batch 01 candidate. Statuses below distinguish an operating connection from configured key names and prior isolated tests. Additional spending is ₹0. No deployment was requested.

| Connection | Status | Actual evidence and limits |
| --- | --- | --- |
| Render hosting and HTTPS | PASS | Existing service `srv-dcboafu8bjmc739qjq8g` is a Free Node web service in Singapore, one instance, automatic deploys off. HTTPS `/api/health` returned 200 with HSTS and CSP. The service's custom health-check path is empty, despite `/api/health` being available. No settings were changed. |
| Supabase database and TLS | PASS | Existing private activation record reports `verify-full` session-pooler login, restricted-role validation and guest-function execution on finn-public. The deployed database adapter requires certificate validation and a restricted runtime login. The live database-backed gallery returned 200 with total zero and `no-store, private`. The prior runtime activation was reused, with no password reset, migration, or private staging modification. New authenticated hosted writes are pending Google login. |
| Google OAuth | PASS | The disabled-provider error is fixed. After the approved callback addition and the owner's private secret entry, Supabase confirmed Google Enabled. The owner completed real Google consent. FINN returned to HTTPS `/profile`, showed authenticated onboarding and a Sign out action, and retained authentication after a page reload. This verifies the client-secret exchange and actual callback without mocked authentication. |
| Session management | PASS | Real hosted Google login survived reload. The owner entered college details directly and saved the profile, which persisted across reload. A held Found report was readable in the owner's My Reports after reload. Sign out in Settings > Account returned to Continue with Google, remained signed out after reload, and My Reports then required sign-in. This verifies the normal logout path; old-token replay and expiry timing were covered in prior disposable tests, not newly exercised on hosted data. Renewal remains deferred with migration 0022. |
| Cloudinary private media | PASS | An actual hosted Found submission uploaded a non-sensitive licensed calculator photograph using the deployed authenticated private-media adapter and returned confirmed held success. The record persisted in My Reports and remained absent from the public gallery. Direct unauthenticated Cloudinary-origin access and deletion/retention were not separately tested. |
| Cloudflare Turnstile | PASS | The owner saved the hosted profile and the agent submitted a held Found photo report through the real browser. Both used the deployed Managed widget and the unchanged server Siteverify path. The report action became enabled only after the real challenge completed. Interaction-only mode and server hostname/action/replay validation remain enforced. No test key, intercepted token or bypass was used. |
| Groq Ask FINN | PASS | One non-sensitive live question, "How do I report a lost item?", returned HTTP 200 and `kind: answer` in 776 ms. The deployed server obtains that result only after the configured provider returns valid fact identifiers. It returned neither FAQ fallback nor a fabricated response. This verifies that request, not ongoing quota availability or every language. One provider request was used. |
| Native SigLIP worker | FAIL | Existing native CI run `48014115036`, job `147298879182`, failed its unchanged RSS assertion. Actual log values are peak RSS 526,737,408 bytes, cap 512,000,000 bytes, peak cgroup 435,838,976 bytes, model load 18,697 ms, first text/image 21,600 ms, warm image 10,099 ms. The Render workspace lists only the web service and the start command starts no worker. No matching worker process was found on the inspected workstation. Hosted worker connection is not configured. No model or memory test was changed or rerun. |
| Moderation worker | NOT CONFIGURED | The Render service runs only `node server/index.ts`. Workspace inventory lists no worker service, and no moderation worker process was found locally. Existing deterministic checks and the private reviewer workflow do not establish a running AI moderation worker. |
| Web Push | NOT CONFIGURED | Render has no `FINN_WEB_PUSH_PUBLIC_KEY`, `FINN_WEB_PUSH_PRIVATE_KEY`, or `FINN_WEB_PUSH_SUBJECT` key names. Live `/api/push/device` returned 200 with no public key or registration. No push worker is configured. Device delivery remains unverified. |
| GitHub and CI/CD synchronization | PASS | Remote render branch is `01476643`, main is `7410eda`, matching the synchronized local branches. Render targets `codex/render-free`, with automatic deploys off. Quality workflow `48014114968` succeeded on the live commit. Native workflow failed separately as recorded above. Local Batch 01 edits remain uncommitted and are outside the live release. |

## OAuth decisions and pending private handoff

The existing Google project is `finn-517013`, client FINN Web. The saved callback addition is `https://pthopcbcaqmstzvzmgnh.supabase.co/auth/v1/callback`. It supplements the existing staging callback. No new client or account was created.

The public Supabase redirect allowlist already contains `https://finn-necn.onrender.com/api/auth/callback`. Its Site URL remains `http://localhost:3000`. Explicit allowed redirects can use the correct return URL, but the fallback Site URL requires approval to change to the public origin. It was inspected without modifying it.

The owner confirmed the saved secret was unavailable and subsequently confirmed private entry of a replacement secret in Supabase. The agent checked only that the field was populated, then saved the approved provider configuration. Supabase confirmed Google Enabled and Successfully updated settings. The owner completed real Google consent and profile onboarding. Reload preserved the account and profile. The secret and college details were neither printed nor recorded by the agent.

## Actual authenticated hosted verification

The held Found test was named `Phase A isolated test calculator`. Its description explicitly identified connection testing, credited the licensed photograph, and stated it was not a campus find. Location and custody fields also explicitly identified a test record. The photograph came from the already inspected local collection: Casio calculator photo by Shwangtianyuan, CC BY-SA 4.0. No person or private account information appeared in it.

The real browser selected the photo, completed the actual Managed widget, and submitted through `/api/reports`. FINN displayed `Item submitted. Under review.` The owner saw the saved entry and held state in My Reports after reload. A separate signed-out public gallery request returned total zero. The test report was then withdrawn through the normal confirmation control and displayed `Withdrawn`. This retains an auditable private test record without publishing it or fabricating campus activity. No reviewer clearance or manual database modification was used.

Finally Settings > Account > Sign out completed. The profile showed Continue with Google, stayed signed out after reload, and My Reports required sign-in. Longer session expiry, old-token replay, Cloudinary-origin URL access and irreversible media deletion were not newly tested on the hosted account. The user-created profile and withdrawn test record remain in finn-public under the existing retention rules.

## QR 503 findings retained for Phase B

The prior Batch 01 concurrent browser run produced a Compact download 503 and a sequential rerun succeeded. A new, bounded connection diagnostic used a disposable local database and a synthetic tag. Three concurrent actual Compact exports returned **200, 200, 503**. After their bodies completed, the same endpoint returned **200** on sequential retry. The result is saved in ignored `test-results/phase-a/qr-concurrency.json`.

The server deliberately rejects requests when two tag renders are active. Separately, the generic 503 handler also covers unexpected failures including QR decoder rejection. The diagnostic confirms the capacity-limit route to a 503. It does not identify which route caused the original browser failure because that run did not retain the internal rejection cause. Phase B should preserve decoder validation and resource limits while investigating request overlap and safe retry feedback. No QR implementation was changed in Phase A.

## Evidence links

- [Quality CI](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48014114968)
- [Native inference CI failure](https://github.com/daddysatyeah/FINN-NECN/actions/runs/48014115036)
- [Supabase Google configuration](https://supabase.com/docs/guides/auth/social-sign-in/auth-google)

The authorized OAuth repair and hosted profile, upload, report persistence and logout verification are complete for the scope described above. Native inference remains failed; moderation worker and Web Push remain unconfigured. Direct Cloudinary-origin denial, deletion/retention, physical push delivery and expiry timing retain their stated limitations. The current deployment and all Batch 01 edits are preserved. Phase B has not started.
