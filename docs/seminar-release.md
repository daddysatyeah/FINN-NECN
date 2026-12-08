# December 8 seminar release

The Cloud Run image starts the read-only seminar showcase. It uses the existing FINN frontend, public fields from the isolated Batch 2 workflows, and a checked set of eight licensed photographs. It has no database connection, OAuth handler, app session cookies, provider secrets or write operations. Sample recognition retains the existing seven-day expiry. Restricted graduation portraits use FINN’s existing public fallbacks.

## Prepare the release

From a clean checkout, run `npm ci`. Keep the original Batch 2 showcase running on IPv4 loopback port 4225. Pass its existing data directory to `node scripts/export-seminar-showcase.mjs`. The export creates ignored `seminar-data/` with public gallery records, sample recognition, aggregate evidence and image credits. Preserve its attribution page. The exporter does not use the staging project or create records.

Build with `npm run build -- --mode seminar`, then run `node server/seminar.ts` for a loopback check on port 4230. The normal `npm run build` and `npm run serve` still build and start the authenticated application. The seminar Dockerfile builds the separate showcase mode and copies only the runtime sources, browser bundle and approved sample export. Run `docker build --platform linux/amd64 -t finn-seminar .` from the clean release context. Verify the resulting image before publishing it.

Once the owner provides an authorised, active, non-chargeable Google Cloud project, deploy the reviewed image using request-based billing, 0 minimum instances, 1 maximum instance, 1 vCPU, and 512 MiB in a Tier 1 region. Use Google’s assigned HTTPS URL. The app listens on the injected `PORT` in container mode. Leave provider environment variables and worker services unset. Verify with a signed-out browser and confirm the read-only endpoints again. Review network egress, image storage and build allowances before provisioning.

## Authenticated release gates

A Cloud Run hostname must be assigned before it can be authorised in the Managed Turnstile widget. Use the same widget’s site key and server-held secret. Add the exact `https://<cloud-run-host>/api/auth/callback` URL to the intended Supabase project’s redirect allowlist. Google’s OAuth client retains that project’s Supabase Auth callback. The authenticated server still needs its verified trusted ingress and an isolated production data store before either provider is enabled on a public service.

The native SigLIP, moderation and push workers poll outside HTTP requests. Keep them off in this seminar service. A worker deployment needs separately verified Linux inference, CPU availability and cost. Automatic AI alerts and public photo search remain disabled. Schema 0022 remains deferred.

[Cloud Run pricing](https://cloud.google.com/run/pricing) · [Container runtime contract](https://docs.cloud.google.com/run/docs/container-contract) · [Cloud Run CPU allocation](https://docs.cloud.google.com/run/docs/configuring/billing-settings) · [Managed Turnstile](https://developers.cloudflare.com/turnstile/get-started/widget-management/dashboard/)
