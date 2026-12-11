# Local showcase

Current avatar replacement: the application now bundles the two owner-supplied original WebPs; no private PNG provider is needed for avatar selection. Earlier private-portrait references below describe historical captures. Current README homepage/gallery captures show the approved floating-object homepage and explicitly isolated ten-item sample gallery. Campus Heroes captures use a consented disposable recovery fixture, never actual campus recognition.

The isolated project showcase contains 20 Found reports, 30 Lost reports, 12 completed test recoveries, 12 sample Campus Heroes and 10 active sample FINN Tags. Eight of its Found reports are open in the gallery. These are disposable workflow results. The preserved dataset, original photos and private graduation portraits stay in the local showcase.

A clone can exercise the same app against a fresh in-memory database and mock media transport. Run `npm ci`, `npx playwright install chromium`, `npm run build` and `node scripts/local-showcase.mjs`. The launcher opens FINN in a dedicated Chromium session. To use an existing Google Chrome installation, skip the browser download and add `--chrome` to the launcher command. The isolated profile uses a test session and the preview widget uses documented loopback-only testing credentials. The app starts without seeded reports. Use the Lost and Found controls with non-sensitive data, and stop the process to discard the session and database. Google OAuth, live push and hosted services are disconnected. Treat this helper as a local workflow preview.

The public screenshots use FINN’s actual desktop and mobile pages. The populated gallery, tags and recognition use sample records. The Match Inspector shows the application comparing the same cleared source photo submitted in a controlled local photo-only example, with no claim of production accuracy. Graduation portraits are omitted and identity surfaces use their neutral or FINN-branded fallbacks.

## Photo sources

| Photo | Source rights |
| --- | --- |
| Pencil case | [Public-domain source and attribution](https://commons.wikimedia.org/wiki/File:Pencil_case.jpg) |
| Brown hair clip by Sinistersweet | [CC0 source](https://commons.wikimedia.org/wiki/File:Hair_clip_-barette_-dark_brown_2.jpg) |
| Lunch box by Husky | [CC0 source](https://commons.wikimedia.org/wiki/File:Box-veggies-and-two-apples.jpg) |
| White earbuds by WrS.tm.pl | [Public-domain dedication](https://commons.wikimedia.org/wiki/File:ActiveSound_wireless_earbuds_by_Hykker_(POJM200483).jpg) |

The photographed objects are reproduced in UI captures. The self-hosted Plus Jakarta Sans font includes its [OFL license](../app/public/fonts/OFL.txt).
