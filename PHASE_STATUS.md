# December 8 seminar release preparation

- **PASS** — Shared Turnstile distinguishes expired or transient attempts from a misconfigured widget. Interaction-only mode and server-side Siteverify, hostname, action, age and replay checks remain in place. In Chromium, a simulated hostname failure blocked submission, a claim retry preserved evidence, and real Cloudflare dummy verification passed loopback Lost and Found reporting. The claim recovery browser test used disposable verification.
- **PASS** — Normal and seminar builds, lint, typecheck, 18 focused server tests and 3 Turnstile browser tests passed. The signed-out seminar build passed Chromium at 1440 px and 390 px. It rendered eight cleared gallery photos and 12 sample Campus Heroes. Browser checks made no external requests. The release API denied writes with HTTP 405 and private, OAuth and restricted-artwork paths with HTTP 404. The local Cloud Run environment check verified `0.0.0.0`, an injected port, HTTP 200 and HSTS.
- **BLOCKED** — Google Cloud Console showed billing disabled on the FINN-NECN project. Cloud Run, public HTTPS and hosted OAuth, Turnstile and database checks were not run. The Linux container and native inference were not executed on this Windows workstation. The authorized fallback leaves Google sign-in, report and claim writes, live AI, private tags and notification workers off. No cloud resources were created. Additional spending was ₹0.


## Publication status

- **PASS** — Independent npm lockfile install, build, lint and TypeScript checks. The build emitted a React Router directive warning and exited successfully.
- **PASS** — 14 focused server tests for tags, QR decoding, authorisation, trusted proxy handling, renewal and logout. Session renewal passed in disposable tests and remains disabled on hosted schema 0021.
- **PASS** — Six Chromium captures of the actual application. The Match Inspector used native SigLIP on a controlled local photo-only case. The preserved Batch 2 showcase was read for sample recognition and tag screenshots. Gallery imagery is independently cleared as public domain or CC0. Portrait artwork and the original showcase records remain private.
- **PASS** — The cloneable showcase launched in a dedicated installed-Chrome session on loopback. An unauthenticated client stayed a guest and restricted artwork returned HTTP 404. The default bundled Chromium executable could not launch on this Windows host. The documented `--chrome` option passed.
- **PASS** — All 12 protected verification hashes matched. The original local checkout, history and existing showcase were preserved.
- **BLOCKED** — Production rollout still needs managed HTTPS and Turnstile reliability, authorised review and dispute decisions, retention and erasure approval, an off-host restore rehearsal, target-host native worker verification and physical push and QR checks.
- **DEFERRED** — Migration 0022, automatic AI match alerts, public gallery photo search and external analytics. Phase 09.7 remains cancelled.
- **NOT RUN** — New hosted verification, live Web Push, physical QR testing and application deployment. Additional cost ₹0.

## Render Free preparation

- **PASS** — The Render profile uses the normal interactive app and verifies the assigned HTTPS host, injected port and the Free web service setting. The public edge check rejects missing, invalid or repeated client-IP headers. Tests covered the health exception, rate isolation, secure OAuth cookies, replay rejection and unauthorized writes.
- **PASS** — A native co-resident Windows smoke test returned authentic image and text embeddings. Peak process RSS was 427,778,048 bytes. Load took 3.080 s, the first text plus image pass took 3.100 s, and a warm image pass took 0.475 s. The public-branch Linux check covers the stricter 512,000,000-byte and 0.1 CPU test.
- **PENDING** — No hosted Render service was provisioned. Live ingress, the isolated database and media credentials, Google consent, Managed Turnstile on the final hostname, reviewer approval and operational worker placement still require verification. The web process leaves model weights and workers off. Additional spend ₹0.
