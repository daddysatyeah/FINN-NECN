# Event worker runner

The current computer is not an operational dependency. Use an authorized event laptop with internet access. This preparation does not establish that the other laptop runs FINN successfully. No worker has been started against hosted records by this preparation.

The autonomous release candidate is on `codex/final-completion`. It adds documented native telemetry opt-out before ONNX import. Its Linux memory gate has passed under the original cap; see [final completion evidence](final-completion.md) for the final revision and remaining gates. The earlier private ZIP remains a historical checkpoint; prefer the final candidate source for a new setup.

## Cloud decision

Checked official documentation during Phase B:

- [Render Free](https://render.com/docs/free): no Free background-worker service; Free web services sleep after 15 minutes without inbound traffic. Do not add artificial keepalive traffic.
- [Hugging Face Spaces](https://huggingface.co/docs/hub/spaces-overview): CPU Basic has no hourly charge, but creating Docker/Gradio compute Spaces currently requires a paid plan, with a ZeroGPU exception that does not establish compatibility with FINN's Node CPU worker. Outbound networking is limited to ports 80, 443 and 8080; FINN currently needs the TLS session pooler on 5432. Not a verified compatible zero-spend worker.
- [GitHub Actions terms](https://docs.github.com/en/site-policy/github-terms/github-terms-for-additional-products-and-features#actions): use the existing Linux workflow for software verification, not as an application/serverless runtime. No production database or media credentials should be added to that CI test.

No always-on cloud worker was verified or provisioned. This is not a claim that every cloud provider is unsuitable. A new VM/grant would require account eligibility, capacity, zero-spend controls and native inference verification before selection. The portable runner is the immediate prepared route; no paid plan or account change is required.

## Prepare the other laptop before travel

1. Clone the existing repository's codex/final-completion branch into a new directory, or transfer the latest audited private ZIP. The candidate is committed and pushed; earlier private archives are separate checkpoints. Preserve package-lock.json. Exclude `.env*`, logs, test results, dumps, private media, restricted avatar artwork and `node_modules`. Do not upload a private transfer bundle to the public repository.
2. The event laptop is **Windows x64**, confirmed by the user. The clean installation was tested with **Node 26.13.1 / npm 11.20.0**. Use that tested Node version where available; the entry point rejects Node older than 22.22. Linux Node 24.22.1 also passed the unchanged native memory gate; physical event-laptop verification is still pending. Run `npm ci --include=dev --no-audit --no-fund` on the destination, with `ONNXRUNTIME_NODE_INSTALL=skip` as in the existing CPU CI. The CPU native imports and real inference passed with this setting. Do not copy native dependencies from another OS or architecture. No install-script approval or package upgrade was needed in the clean verification.
3. For matching/moderation, copy the four regular files from `.cache/finn-siglip` to the same relative directory on the destination, following the source junction to its files rather than copying its machine-specific link. Or run `npm run matching:model` once on the destination to fetch the same pinned revision. That script verifies sizes and hashes and skips correct files. Do not download a replacement model. Push alone needs no model.
4. Keep a private configuration file **outside the checkout**, protected by the destination OS account permissions. Enter the existing restricted finn-public runtime connection privately. Never use the staging project, owner/service-role credentials or account secrets in command arguments.
5. The public Supabase trust certificate is included at `certs/supabase-prod-ca-2021.crt`; it contains no private key. Set `SUPABASE_CA_CERT_PATH` to its destination absolute path. Expected SHA256: `700723581420dd1ac98fd7e9ac529f0ef210eadcaf87fc868a3ad7d114c2f3b7`. The runner enforces this hash. Keep TLS verification enabled. Do not copy the old computer's absolute path into the destination configuration.

Required names for every worker: `FINN_DATABASE_URL`, `SUPABASE_CA_CERT_PATH`.
Matching/moderation also require `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`.
Push requires `FINN_WEB_PUSH_PUBLIC_KEY`, `FINN_WEB_PUSH_PRIVATE_KEY`, `FINN_WEB_PUSH_SUBJECT`. Use the same VAPID pair as the web application; do not generate a new pair on each laptop. Web-process activation and real subscription/delivery verification remain pending.

## Run from the destination checkout

Replace `/absolute/private/workers.env` with the local private file path (on Windows use a quoted drive path). These commands contain a file path, never a credential value:

```sh
node --env-file="/absolute/private/workers.env" scripts/local-worker.mjs matching --check
node --env-file="/absolute/private/workers.env" scripts/local-worker.mjs moderation --check
node --env-file="/absolute/private/workers.env" scripts/local-worker.mjs push --check
```

Preflight checks the public-project connection shape, required settings, installed dependency versions against the lockfile, native imports, CA hash and all four pinned model sizes/hashes for matching/moderation. Push also validates the VAPID pair. It does **not** prove correct provider credentials, perform a database TLS handshake, run inference or deliver push. No model is downloaded by the runner. A missing/corrupt artifact fails closed.

After entering the private destination configuration, use `--probe` instead of `--check` to verify the actual restricted database login and TLS without processing queue jobs. This executes the existing read-only database startup checks and closes the connection. Do not combine `--check` and `--probe`.

After approval to process public-project jobs, run the selected command without `--check`; add `--once` for one bounded poll/batch. Run the three modes in separate terminals if continuous processing is needed. Close with Ctrl+C. On Windows, the supervisor sends a private parent-child IPC stop so workers can close their database/model resources; after 100 seconds it terminates a stuck child. Other systems can also use SIGINT/SIGTERM. Do not kill the entire terminal during a graceful stop. Start only one instance per mode for the event. Keep the laptop awake, online and powered. Workers use the durable database queues and existing leases, idempotency and budgets. Model loading is lazy. Matching and moderation are separate processes and consume RAM separately; aggregate load on the actual event laptop remains unmeasured.

A failed continuous worker is restarted at most three times after 5, 15 and 30 seconds. Configuration preflight failures and `--once` runs are not retried. On exhaustion, restore connectivity or correct private settings, rerun `--probe`, then restart the same command. No jobs, leases, attempts or budgets are reset. A job already marked unavailable is not silently resubmitted. An interrupted active job must wait for its normal lease/retry rules. This is bounded process recovery, not a continuous-availability guarantee.

No local HTTP endpoint or inbound firewall opening is needed for these workers. Private review is separate: reviewer designation is deferred, dedicated database login/grants and approved loopback OAuth remain blockers. Do not give ordinary participants reviewer privileges. Moderation cues do not automatically clear held photographs.

## Private credentials and reviewer

Before entering credentials, create a directory outside the checkout and restrict its Windows ACL to your own account and SYSTEM (Properties → Security → Advanced → disable inheritance, remove other principals). On Linux the equivalent is a private directory with mode 700 and files with mode 600. Enter values in a local editor; never paste them into chat, command-line arguments, screenshots or Git. Transfer private settings separately using an encrypted channel or encrypted removable drive. The portable source bundle deliberately contains no credential file. Do not export Render secrets into a public build. Do not copy staging `.env`.

Use a separate private reviewer file with `FINN_REVIEWER_DATABASE_URL`, `SUPABASE_CA_CERT_PATH`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `FINN_RATE_LIMIT_SECRET` (at least 32 decoded random bytes in base64url), Cloudinary's three names, `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. The publishable key is not a service-role key. Reuse only the authorized public-project provider resources; keep Managed Turnstile verification and never place a test key in the public environment.

```sh
npm run build
node --env-file="/absolute/private/reviewer.env" scripts/local-reviewer.mjs --check
node --env-file="/absolute/private/reviewer.env" scripts/local-reviewer.mjs
```

The reviewer check verifies dependencies, built index, public-project configuration and CA without a connection or privilege grant. Startup additionally checks restricted database membership and `finn_local_reviewer` access, then binds only `127.0.0.1:4247`. Open `http://127.0.0.1:4247/profile` for real Google sign-in, then `/review` with the designated account. Guests and undesignated/expired accounts receive 404. Use a separate browser profile to avoid loopback cookie collisions with other FINN servers. The runner does not create its login, grant privileges, apply migrations or self-designate a reviewer.

Before operational use, separately approve the dedicated reviewer login/grants, an expiring reviewer account designation, the Supabase allowlisted redirect `http://127.0.0.1:4247/api/auth/callback` and compatible real Managed Turnstile loopback configuration. These external settings have not been changed. Do not change the staging callback. Ctrl+C closes the listener and pool, allowing ten seconds for HTTP requests before closing remaining connections. After a database outage, requests return an honest 503; the pool can reconnect. If startup fails, correct connectivity and start the same command again. No automatic review decisions or ownership resolution are introduced.

## Clean-install evidence — December 9, 2026

Separate source directory, fresh `npm ci` (264 packages), no copied `node_modules`, credentials, private portraits or `.env`; model files copied as regular files, not the old junction. This is a clean dependency installation on the same Windows x64 host, **not physical verification on the other laptop or a fresh Windows VM**.

- Build, typecheck and lint: PASS. Existing React Router directive warning remains.
- All four pinned model files verified without downloading. Deliberately corrupted tokenizer and missing dependency were rejected; files were restored and revalidated.
- Unchanged native co-resident memory check: **405,909,504 bytes** RSS / **512,000,000 bytes** cap; load 1,865 ms, first text/image 2,993 ms, warm image 814 ms. This is one sample, not a cross-device benchmark or Linux result.
- Real native text-only, photo-only and combined jobs persisted candidates in disposable PostgreSQL; owner inspector and cross-account denial passed, alerts stayed off.
- Supervisor tests use real child processes, bounded failure injection, restart exhaustion, cancellation and Windows IPC shutdown. Reviewer tests inject a disposable PostgreSQL adapter, exercise the actual HTTP listener and authorization, interrupt/recover database access, and release/reuse the port. They do not prove hosted reviewer TLS or Google consent.
- Existing push/review regression coverage passed with transport explicitly simulated. Real hosted push remains blocked by web-process VAPID activation; live read-only inspection still returned `publicKey: null` with HTTP 200. No deployment or push message occurred.

## Event readiness gate

- Destination: locked dependency install and pinned model digest verification.
- Destination: restricted TLS connection and real non-sensitive matching/moderation jobs, resource measurement and queue retry after restart.
- Approved web activation: genuine opted-in push receipt and unsubscribe, using the same VAPID pair.
- Authorized reviewer and separate hosted multi-account recovery evidence.

None of these destination/hosted checks is inferred from the configuration preflight. Linux 512,000,000-byte inference acceptance and previous failed AI accuracy gates remain unchanged. Automatic matching alerts stay disabled.
