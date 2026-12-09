# Environment and database setup

These bootstrap steps are for a newly authorized empty environment only. The existing public project and private staging are already configured; do not rerun migrations, reset roles or rotate passwords for event startup. Follow the [event-day guide](event-day.md) and [finn-public-only portable runner](portable-workers.md) instead. New provider/account settings still require the owner's authorization.

Use a dedicated empty staging project with PostgreSQL 17 or later. Run the bootstrap as the authorised migration operator over verified TLS. Rehearse the rollback first. Both files refuse to run against a database with an existing FINN schema or roles.

```sh
node scripts/prepare-staging-migrations.mjs --rollback --output finn-rehearsal.sql
psql -X -v ON_ERROR_STOP=1 -f finn-rehearsal.sql
node scripts/prepare-staging-migrations.mjs --output finn-bootstrap.sql
psql -X -v ON_ERROR_STOP=1 -f finn-bootstrap.sql
```

Configure the operator connection outside the shell history, with `PGSSLMODE=verify-full` and the provider CA if needed. Keep the generated SQL outside tracked paths. The bootstrap applies 20 migrations through 0021 and creates the restricted `finn_staging_login` role. Set its password using `\password finn_staging_login` in psql, then enable login using `ALTER ROLE finn_staging_login LOGIN;`. Use that role for the runtime database URL and keep the operator credentials separate. The runtime can assume `finn_runtime` and has no direct access to the schema. Migration 0022 and its session renewal setting are deferred.

Copy `.env.example` to `.env` and fill in the following values locally.

| Configuration | Required values |
| --- | --- |
| Application | `FINN_APP_ORIGIN` defaults to `http://127.0.0.1:4174`. Supply an independent random base64url value of at least 32 bytes for `FINN_RATE_LIMIT_SECRET`. |
| Database | `FINN_DATABASE_URL` uses the restricted login and verified TLS. Set `SUPABASE_CA_CERT_PATH` when the project CA is required. |
| Sign-in | `SUPABASE_URL` is the project’s HTTPS origin. Supply its `SUPABASE_PUBLISHABLE_KEY`. |
| Media | Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY` and `CLOUDINARY_API_SECRET` for authenticated media. |
| Turnstile | Set `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY` for the configured hostname. Cloudflare’s documented test pair is for isolated loopback verification. Use managed production credentials for the deployed hostname. |
| Trusted ingress | For a non-Render HTTPS origin, `FINN_TRUSTED_PROXY_KEY` is a separate random base64url value of at least 32 bytes. Configure the loopback proxy to discard client-supplied forwarding headers and add the authenticated FINN proxy headers documented in `server/ingress.ts`. On the existing Render Free service use its verified public ingress configuration and leave this key unset, as required by `server/render-runtime.ts` and [Render setup](render-free.md). |
| Optional | Set `GROQ_API_KEY` for conversational support. For push, set the three `FINN_WEB_PUSH_*` entries and start `npm run push:worker`. Leave `FINN_SESSION_RENEWAL_KEY` unset with schema 0021. |

In Google Cloud, add the Supabase Auth callback shown in the Supabase Google provider settings to the OAuth client’s authorised redirects. Enable Google in Supabase Auth and enter the Google client ID and secret. For local testing, set the Supabase Site URL to `http://127.0.0.1:4174` and allow `http://127.0.0.1:4174/api/auth/callback`. Use your approved HTTPS origin and exact callback for a hosted setup.

Run `npm run build` followed by `npm run serve`, then open the configured origin. Run `npm run matching:model` to fetch the pinned CPU SigLIP model from Hugging Face, then start `npm run matching:worker`. Start `npm run moderation:worker` separately to run the assisted review worker. The planned production reviewer and escalation process still requires approval.
