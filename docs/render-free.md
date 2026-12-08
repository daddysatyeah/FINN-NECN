# FINN on Render Free

Use the interactive Node web service in `render.yaml`. The Blueprint creates one Free service and disables automatic deploys. Keep the workspace on Hobby with no payment method. Configure it only after selecting the intended deployment branch and reviewing the free allowances. If included usage runs out, expect suspension or a build pause. Cold starts and the single-instance Free plan make this setup suitable for a limited demonstration. [Render Free limits](https://render.com/docs/free)

| Setting | Value |
| --- | --- |
| Runtime | Node.js 24.22.1 |
| Build command | `npm ci --include=dev --no-audit --no-fund && npm run build` |
| Start command | `node server/index.ts` |
| Health check | `/api/health` |
| Plan | Free, one instance |
| Auto-deploy | Off |

## Environment

Enter the following values privately in the Render dashboard. The Blueprint declares names only.

- Database and identity — `FINN_DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`
- Private media storage — `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`
- Request verification and rate limits — `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, `FINN_RATE_LIMIT_SECRET`
- Ask FINN — `GROQ_API_KEY` from the verified Free organization

Set `SUPABASE_CA_CERT_PATH` only if the endpoint needs a CA file. Upload the certificate through Render’s secret-file settings and refer to its absolute path. The existing adapter requires a restricted login and rejects untrusted TLS. Use the provider’s IPv4-compatible endpoint when needed, with session pooling if using the Supabase pooler. Leave `FINN_SESSION_RENEWAL_KEY` unset on migration 0021.

Render supplies `PORT`, `RENDER_EXTERNAL_URL`, `RENDER`, `RENDER_SERVICE_TYPE`, and `RENDER_CPU_COUNT`. The Blueprint sets `NODE_VERSION`, `NODE_ENV`, `SKIP_INSTALL_DEPS` and `ONNXRUNTIME_NODE_INSTALL`. Omit `FINN_APP_ORIGIN` and `FINN_TRUSTED_PROXY_KEY` for this mode. The service accepts the assigned `*.onrender.com` HTTPS host and trusts a single valid `CF-Connecting-IP` supplied through public Render Free ingress. The Free tier's lack of private-network ingress is part of that trust boundary. Changing compute tier or adding domains requires a new ingress review. [Render web service contract](https://render.com/docs/web-services) · [Public proxy header](https://render.com/articles/host-pocketbase-on-render) · [Render private networking](https://render.com/docs/private-network)

## Provider setup and release gates

1. Choose an isolated hosted database approved for this environment. Apply migrations through 0021 with the operator account, then use the restricted FINN runtime login and verify TLS. Keep the existing private staging records and credentials isolated.
2. In the intended Supabase project's Authentication URL Configuration, allow the exact `https://<service>.onrender.com/api/auth/callback` and set the intended app origin. The Google client authorises the same Supabase project's `https://<project>.supabase.co/auth/v1/callback`. Verify Google consent and callback in a browser.
3. Add the exact assigned Render hostname to the Managed Turnstile widget and use its paired live credentials. FINN rejects Cloudflare dummy keys in Render mode. Verify successful and rejected report and claim submissions, cookie attributes, and signed-out access denial.
4. Confirm the free-plan quotas for Supabase, Cloudinary, and Groq. Before opening public writes, verify authorised photo review, backup restore and the approved dispute and retention policies. The local reviewer interface is outside public ingress.
5. Native matching, moderation and push workers are separate processes. The web service starts without model weights or worker processes. If authorised, run the existing native worker from an already available machine using a dedicated connection to the isolated hosted environment. A Free Render service can sleep after 15 minutes. Automatic AI item-match alerts remain disabled. [Supabase Google provider](https://supabase.com/docs/guides/auth/social-sign-in/auth-google) · [Supabase redirects](https://supabase.com/docs/guides/auth/redirect-urls) · [Cloudflare Siteverify](https://developers.cloudflare.com/turnstile/get-started/server-side-validation/)

## Native model check

`node scripts/check-render-siglip.mjs` runs the pinned CPU model with the application loaded, verifies finite image and text embeddings, and reports real latency and peak memory. The public-branch GitHub check uses an offline Linux container for inference, capped at 0.1 CPU and 512,000,000 bytes. This checks one small workload. Actual Render performance under concurrent uploads, QR generation and authorised review remains a separate verification gate.

The Linux check passed. Peak cgroup memory was 411,987,968 bytes and peak process RSS was 503,128,064 bytes. Model load took 13.508 s. The first text and image inference took 10.593 s after loading, and the next image took 2.898 s. The fixture used one synthetic object image, a text prompt, and the same web process. It made no provider calls. The web-service start command leaves the worker off pending target-host concurrency measurements. [Linux check](https://github.com/daddysatyeah/FINN-NECN/actions/runs/47967039068)
