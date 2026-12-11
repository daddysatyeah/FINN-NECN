# Graduation avatars

The owner supplied `male-graduation.webp` and `female-graduation.webp` as original replacement artwork and explicitly authorized their use in FINN on December 11, 2026. The files are copied unchanged to `app/public/avatars/graduate-male.webp` and `graduate-female.webp`. No general third-party redistribution license was supplied; the authorization here is for this project.

The stable `graduate-male` and `graduate-female` preference IDs preserve existing database selections. Onboarding and settings use the existing authenticated avatar endpoint and do not enable public-sharing consent automatically. Header, profile, personal card and consented recognition resolve the same IDs. No preference or failed artwork uses the existing neutral fallback. Shared Hero images continue using the FINN badge.

The application no longer requires `/avatar-art/inventory` or a private PNG directory. The obsolete private provider has been removed and the optional historical integration check now uses the supplied WebPs. Old private PNGs remain outside Git. Do not remove legacy data fields or migrations as cosmetic cleanup.

Merged-ancestry branch candidates for owner review: `codex/exhibition-fixes`, `codex/final-completion`, `codex/render-free`, `mission-100-hardening`. Their tracked tips are ancestors of the local candidate. This does not establish operational obsolescence: `codex/render-free` has been the live deployment branch. No branch was deleted, moved or force-pushed.
