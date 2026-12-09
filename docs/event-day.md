# Event-day guide

Baseline: `daac99dc0c1fb9f31c0890726cee4faeb5b37b2f`. Use the latest audited `codex/final-completion` revision for the portable worker startup correction. This guide does not authorize a deployment, credential rotation, reviewer designation or deletion. The existing website remains on its current deployment until a separately permitted release.

## Startup checklist

1. Bring the Windows x64 laptop, charger, internet connection, the audited ZIP or candidate checkout, and privately transferred settings. Use a new extraction directory. Never overwrite an existing checkout or copy staging `.env`.
2. Verify the archive SHA256 against the handover and its internal file-hash manifest. The earlier RC1 archive remains a historical baseline; it predates the worker-startup race correction. The current archive is `event-windows-x64-audited.zip`. No Node runtime, installed dependencies, credentials or restricted portraits are included.
3. Open PowerShell in the extracted/checked-out root. Check `node --version` and `node -p "process.arch"`. Clean Windows verification used Node 26.13.1 / npm 11.20.0, x64. The minimum supported Node is 22.22. Install locked dependencies and verify the already cached/pinned model:

```powershell
$env:ONNXRUNTIME_NODE_INSTALL = 'skip'
npm ci --include=dev --no-audit --no-fund
npm run matching:model
```

The model command verifies existing file sizes/hashes; it downloads only missing/incorrect pinned files. Do not install another model or copy native dependencies from a different OS/architecture. A failed native import is a setup failure, not permission to report AI success.

4. Keep private settings outside the source directory with access restricted to your Windows account and SYSTEM. Update `SUPABASE_CA_CERT_PATH` for this laptop; the supplied public CA is `certs/supabase-prod-ca-2021.crt`. Do not enter secrets in command arguments, chat, screenshots or Git. See [required names and project restrictions](portable-workers.md).
5. Replace the quoted settings-file path below with the real private path. Run checks and the connection probe before any queue processing:

```powershell
node --env-file="C:\FINN-private\workers.env" scripts/local-worker.mjs matching --check
node --env-file="C:\FINN-private\workers.env" scripts/local-worker.mjs moderation --check
node --env-file="C:\FINN-private\workers.env" scripts/local-worker.mjs push --check
node --env-file="C:\FINN-private\workers.env" scripts/local-worker.mjs matching --probe
```

`--check` validates configuration/artifacts; `--probe` performs restricted database/TLS startup checks without processing jobs. Neither proves AI inference, moderation clearance or push delivery. Push needs the same VAPID pair as the web application and actual activation of its public key.

6. After authorization to process the isolated public project's jobs, start matching, moderation and push in separate terminals by removing `--check`. Use one process per mode. `--once` performs one poll/batch; an idle zero exit is not evidence of inference or delivery. Keep the laptop awake, online and powered. Stop with Ctrl+C and wait for shutdown. Do not close terminals abruptly or reset queue leases.
7. If an authorized reviewer has already been designated and the dedicated role, OAuth callback and real Managed Turnstile configuration are ready, run:

```powershell
node --env-file="C:\FINN-private\reviewer.env" scripts/local-reviewer.mjs --check
node --env-file="C:\FINN-private\reviewer.env" scripts/local-reviewer.mjs
```

Use a separate browser profile at `http://127.0.0.1:4247/profile`, complete real Google consent, then open `/review`. This is loopback-only. The runner cannot grant privileges. Ordinary accounts, expired grants and self-review must remain denied.
8. Open the approved public HTTPS website. Check its health and normal signed-out homepage once; allow for a Free Render cold start. Confirm which commit is actually live. A candidate push does not update Render while automatic deployment is off. Do not announce that local candidate fixes are live until deployment evidence confirms it.

## Genuine product demonstration

Use consenting participants, genuine non-sensitive belongings and actual browser operations. Use real Google accounts and full profile onboarding. Never use test-harness sessions, dummy Turnstile keys, database fixture clearance or SQL edits as event evidence.

A controlled rehearsal must be explicitly labelled and isolated from real campus activity and general subscribers. A genuine return requires an actual physical handover. Do not create a supposed campus loss/recovery simply to populate statistics. If there is no appropriate real incident or approved isolated rehearsal audience, do not manufacture one; show the available steps and identify the blocked portion.

| Sequence | Action and honest result to show |
| --- | --- |
| 1. Browse | Open the actual homepage, allow the first-visit curtain, show navigation, Dynamic Bar, gallery and recognition. Browse as a guest. Empty data is acceptable; do not invent activity. |
| 2. Sign in | Owner and finder each use real Google consent in separate browser profiles/devices. Save full name and self-declared roll number. Do not describe college details as verified. Reload once to show persistence. |
| 3. Lost | Owner submits a genuine eligible lost complaint. A reference photo can replace the required name; otherwise provide the item name. Inspect the privacy information. Complete real Turnstile and wait for the confirmed save. Held photo complaints must say `Complaint submitted. Under review.` |
| 4. Found | Finder submits the actual item photographs, item name, found location and present custody. Keep serial numbers, ownership details and other evidence private. Wait for persistence before appreciation. |
| 5. Review/publication | A separately designated reviewer inspects the actual bytes and public fields, supplies the reason and approves only eligible content. No absence-of-AI-warning shortcut or self-review. Confirm published gallery/status. A published lost report can then reveal `Complaint registered.`, its poster and exact report QR/link. |
| 6. AI | Let the real worker process eligible published reports. Owner opens candidate review/Match Inspector. Compare only authorized photos and actual evidence. A no-match, abstention, unavailable job or explicitly labelled deterministic fallback is a valid outcome. Never force a match or equate similarity with ownership. Automatic AI alerts and public gallery photo search remain disabled. |
| 7. Claim | Claimant submits private distinguishing evidence and any hidden-detail response. Finder reviews it through normal controls. Show that the expected answer/private evidence is not public. A dispute remains pending; do not ask AI to approve ownership. |
| 8. Handover | Follow normal verification and the expiring single-use code. Both parties confirm only after the actual physical return. Show real recovered status/timestamps and the public status link. Do not forge a code, bypass limits or edit database state. |
| 9. Recognition | Inspect the genuine counters and eligible seven-day recognition. Obtain consent before making a real name public. Open the personal Hero card, review its public export/badge fallback and safe item/date, then share only with explicit consent. Do not export the restricted portraits. |
| 10. Tags/QR | Create a private item label, export a real tag and scan the exact HTTPS URL. Show that the landing page hides owner identity. Raw scans must not send notices. A safely published linked Found report can notify the correct owner. If revoking a demonstration tag, do so only with the owner's explicit intent; it becomes unusable. |
| 11. Ask FINN | Ask a short English/Telugu/mixed-language question. Let Groq answer from supported facts or use the authored fallback honestly if unavailable. Ask for the signed-in participant's own report status. Use the validated navigation actions; do not demonstrate another person's private data. |
| 12. Notifications/PWA | In-app notifications are database-backed. Show real browser push only after the web public key is active, the push worker runs, the device explicitly opts in and an eligible event is actually received. Permission prompts, mock transport and an outbox entry are not delivery proof. Test installation on the actual device; explain supported iOS home-screen requirements. |
| 13. Privacy/logout | Use a signed-out context to check owner-only routes deny access. Log out normally and reload. Do not display credentials, personal roll numbers or private evidence on the projector. |

Use high-resolution Compact QR exports when scanning reliability is the priority. Keep contrast, function patterns and the quiet zone intact. The same URL is used for both editions. A local `127.0.0.1` QR cannot be opened by a different phone as if it were the public site. Small compressed/printed scans remain unverified: test the actual size with the intended phones; do not promise universal scanning.

## Emergency troubleshooting

| Symptom | Safe response |
| --- | --- |
| Website cold/slow | Allow the documented free-service startup, check health and service status. Do not create keepalive traffic or buy an upgrade. If unavailable, report the outage rather than presenting a local fixture as live. |
| Google failure/expired session | Check the actual origin and existing allowed callback, then sign in again manually. Keep private credentials out of logs. Do not rotate secrets or change provider settings during this audit. |
| Turnstile retry | Keep the entered form data. Check connectivity, let the widget obtain a fresh token and retry the same intended submission. A sitekey/hostname configuration error requires an authorized configuration correction, not repeated clicks, dummy keys or a security bypass. |
| Submission timed out | Check My Reports/normal receipt reconciliation before starting a new report. Preserve the existing form/idempotency state. Do not announce success unless the database-backed application confirms it. |
| Worker stop/crash | Ctrl+C requests a bounded graceful stop. Startup now waits for the supervisor's acknowledgment, preventing a lost early stop. Failed continuous workers restart at most three times after 5/15/30 seconds. After exhaustion fix connectivity, run `--probe`, then restart one process. Do not reset leases, attempts or budgets. |
| Missing model/native module/CA | Run the model hash check or locked installation; check Node/x64 and the destination CA path. Never disable certificate validation. A failed model stays unavailable; do not manufacture AI output. |
| Held report/review 404 | Confirm the legitimate designated reviewer/grant and separate browser profile. Ordinary users must remain denied. A held complaint is not published. Do not grant yourself a role or clear it in SQL. |
| QR 503 | Wait for the active render and retry once after completion, within rate limits. Prefer sequential downloads during troubleshooting. The candidate coalesces same-owner work, but distinct-render capacity and decoder rejection can still fail safely. Never replace the QR with decorative art. |
| No push | Check whether the live web process exposes a public key, then opt-in status, worker, network and actual receipt. Preserve in-app notifications. Do not regenerate VAPID keys, send bulk tests or claim delivery from simulated transport. |
| Disputed ownership | Keep it pending and use the approved campus escalation path when one is designated. Do not alter mutual confirmation or let similarity decide ownership. |

## Rollback

This audit performs **no live deployment or rollback**. For a future permitted release, keep a record of the exact previous deployed commit/build artifact and schema compatibility. The current live baseline is `01476643d1179c357cd47fa39077b50ca986ccd2`, with schema through 0021.

If a new deployment fails, stop further writes and obtain the owner's direction before using the existing service's previous build artifact. A code rollback does not reverse database writes, media, external settings, tags, consent or delivered notifications. Do not reset schemas, delete reports, rotate keys or force-push history. Keep 0022 and irreversible deletion policies deferred. For a local comparison use a new checkout/worktree, leaving the original directory and private settings intact. Old runner revisions predate the startup-stop fix; do not silently switch back to them for unattended operation.

## Tasks requiring the owner's presence or authority

- Privately configure/test the actual event laptop, its network and runtime; transfer secrets separately.
- Complete real Google consent where required; preserve staging callbacks and accounts.
- Designate the reviewer, authorize the dedicated role/grant and loopback OAuth/Managed Turnstile setup. This audit will not do it.
- Approve a controlled hosted release/settings activation if desired; verify actual opted-in push receipt/unsubscribe and full multi-account recovery.
- Supply consenting participants and appropriate real belongings; perform the physical handover. No fictional recovery or publication to a real audience for a synthetic test.
- Test actual Android/iPhone installation, safe areas, permissions, cameras and printed tags. Chromium emulation is not physical-device evidence.
- Approve retention, erasure, dispute authority and restorable-backup custody. Existing proposals are in [the final handover](final-completion.md). No deletions or 0022 migration are activated here.

When a required condition is absent, state the exact unavailable step. Keep working features available; never replace the product with an unlabelled mock or claim the missing verification passed.
