# FINN

**Lost something? Let's get it back.**

FINN gives Narayana Engineering College one place to report a missing item, check what has been found, and confirm a return. Finders can report belongings without posting someone’s contact details in a group chat.

### Product

<img src="docs/screenshots/home.png" width="800" alt="FINN desktop homepage with Lost and Found actions">

<details>
<summary>Explore the product</summary>

| Found items gallery | AI Match Inspector |
| --- | --- |
| <img src="docs/screenshots/gallery.png" width="400" alt="Found items gallery with four sample reports"> | <img src="docs/screenshots/match-inspector.png" width="320" alt="Match Inspector showing comparison photos and recorded evidence"> |
| **Campus Heroes** | **FINN Tags** |
| <img src="docs/screenshots/campus-heroes.png" width="400" alt="Campus Heroes recognition with a FINN badge and sample finders"> | <img src="docs/screenshots/finn-tags.png" width="400" alt="Private FINN Tags management with sample items"> |

<img src="docs/screenshots/mobile.png" width="240" alt="FINN mobile homepage with Lost and Found actions and bottom navigation">

[Screenshot and photo notes](docs/showcase.md)

</details>

### How FINN works

1. **Report.** Describe a missing item or share a reference photo. Found reports include photos and where the finder is keeping the item.
2. **Discover.** Browse published found items, share a missing-item poster, or scan an opaque FINN Tag to start a linked report.
3. **Verify ownership.** Submit identifying details privately. A finder can ask a private question. Unresolved disputes stay pending.
4. **Confirm handover.** The finder and claimant both confirm the return. The app prevents competing claims from completing the same recovery.
5. **Recognise the finder.** A verified return can earn seven days of Campus Heroes recognition. Public identity and card sharing require consent.

### Intelligence

FINN runs quantized SigLIP image and text embeddings in a native ONNX worker. The owner-only Match Inspector shows available item photos, supporting signals and conflicting details for possible matches. A similar item still needs independent ownership verification. Evaluation missed the acceptance gate for automatic item-match alerts, so those alerts and public gallery photo search remain disabled. The application labels its deterministic text fallback when the model is unavailable.

Ask FINN uses Groq on the server for questions in English, Telugu and mixed Telugu-English. The app looks up the signed-in user’s own status separately. Authored FAQs remain available when the provider is unavailable.

### Engineering

| Layer | Technology |
| --- | --- |
| UI | React, TypeScript, React Router, Vite; self-hosted Plus Jakarta Sans |
| Server and data | Node.js, PostgreSQL restricted roles, Supabase Auth |
| Media and safety | Cloudinary authenticated media, Turnstile, authorized photo review |
| AI | Native SigLIP/ONNX retrieval; Groq support with authored FAQ fallback |
| Sharing | Independently decoded Signature/Compact QR, Web Push, privacy-scoped PWA cache |

```mermaid
flowchart LR
    Browser["React, TypeScript and service worker"] -->|Same-origin HTTP| App["Node.js app"]
    Browser -->|Consent| Google["Google OAuth"]
    App -->|PKCE exchange| Auth["Supabase Auth"]
    Auth --> Google
    App -->|Restricted runtime role| Db["Supabase PostgreSQL"]
    App -->|Authenticated media| Media["Cloudinary"]
    App -->|Siteverify| Turnstile["Cloudflare Turnstile"]
    App -->|Scoped question| Groq["Groq"]
    Db <--> Worker["Native SigLIP / ONNX worker"]
    Worker -->|Approved match inputs| Media
    Db --> Push["Web Push worker"]
    Push --> Browser
```

React renders the reporting, gallery and recovery workflows. Node serves the application and APIs on the same origin. Supabase provides Google sign-in and PostgreSQL. Cloudinary stores authenticated media behind authorised delivery. Turnstile checks protected submissions. Separate workers handle matching, moderation and Web Push. The installable PWA caches its shell and static assets.

### Security and privacy

Server-side authorisation and restricted database roles scope reports, claims, evidence and notifications to eligible users. Held photos and private claim evidence stay outside public responses. Moderation holds uncertain submissions for review. Recognition uses a separate public-sharing consent and a revocable verification link. Authenticated API responses and private media stay outside service-worker caches.

### Getting started

For the existing release candidate and event laptop, start with the [event-day checklist and genuine demonstration sequence](docs/event-day.md) and [portable worker setup](docs/portable-workers.md). Do not bootstrap the existing public or private staging databases again. [Final audit evidence](docs/final-independent-audit.md) records the baseline, startup correction and verification limits.

Use Node.js 22.22 or later and npm. A configured backend also needs PostgreSQL 17 or later, Supabase Auth, Cloudinary and Turnstile.

```sh
npm ci
npm run typecheck
npm run lint
npm run build
```

To browse the compiled guest UI without credentials, run `npm run preview` and open [127.0.0.1:4173](http://127.0.0.1:4173). For reporting and recovery with a disposable database, follow the [local showcase instructions](docs/showcase.md). For real Google sign-in and provider-backed operation, follow [environment and database setup](docs/setup.md), then run `npm run serve`. The default application origin is [127.0.0.1:4174](http://127.0.0.1:4174).

To set up matching on a supported CPU host, run `npm run matching:model`, then `npm run matching:worker` alongside the app. The setup script checks the pinned model files before placing them in the ignored local cache.

### Project status

The latest approved homepage has six independently floating objects, exclusive cursor attraction and synchronized curtain/wordmark replay. Found Items includes an explicit isolated [sample view](http://127.0.0.1:4173/found-items?demo=1); these examples never affect reports, claims, notifications or recovery totals.

Avatar selection now uses the two original WebPs supplied by the project owner. The optional onboarding picker and avatar settings share the existing saved preference; no gender is inferred. Public recognition still requires consent and verified recovery. Hero exports retain the privacy-safe FINN badge. See [asset provenance](docs/avatar-assets.md) and [current local verification](PHASE_STATUS.md); older private-PNG test instructions are historical.

Homepage objects, avatars and sample gallery photos are same-origin static files. They work with FINN's existing production image CSP; data-image permissions are not required. The cancelled offline draft feature remains removed. Hosted worker/reviewer activation, push receipt and failed AI accuracy gates are operational/release limitations, not features enabled by the screenshots.

| Scope | Evidence and limits |
| --- | --- |
| Local application | Reporting, authorised photo review, gallery, private claims, mutual recovery, recognition, personal tags and PWA installation were verified locally. The preserved showcase contains sample activity. |
| Hosted staging | Real Google sign-in, profile setup, report persistence, restricted-role authorisation and logout were verified. Hosted workflow QA used an isolated loopback Turnstile runner. |
| Hosted evidence | Real Google consent, onboarding/profile persistence, logout, restricted database/TLS, private photo upload and Managed Turnstile passed within the documented Phase A scope. Linux native inference passed the unchanged memory/CPU gate. This is not a full hosted recovery or accuracy acceptance claim. |
| Remaining gates | Event-laptop private configuration, authorized reviewer/dispute authority, hosted worker and push activation/receipt, full hosted multi-account recovery, retention/erasure and backup decisions, physical-device and printed QR checks. Session renewal migration 0022 remains deferred. The candidate does not change the current live deployment. |

### Author

[daddysatyeah](https://github.com/daddysatyeah)
