import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { startReportingFixture } from '../tests/reporting-fixture.mjs'

const live = process.argv.includes('--live')
const label = process.argv.find(value => value.startsWith('--label='))?.slice(8) ?? (live ? 'live' : 'candidate')
const delay = Number(process.argv.find(value => value.startsWith('--api-delay='))?.slice(12) ?? 0)
const primary = process.argv.includes('--primary')
if (!/^[a-z0-9-]+$/.test(label) || !Number.isFinite(delay) || delay < 0 || delay > 5000 || (live && delay)) throw new Error('Invalid measurement arguments.')
const fixture = live ? null : await startReportingFixture({ activity: true, recovery: true })
const origin = live ? 'https://finn-necn.onrender.com' : fixture.origin
const cases = [
  ['Lost', '/', 'main a[href="/lost"]', '/lost', 'input[name="name"]'],
  ['Found', '/', 'main a[href="/found"]', '/found', 'input[name="name"]'],
  ['Found items', '/', '.browse-link', '/found-items', 'input[type="search"], input[placeholder="Search items"]'],
  ['Campus Heroes', '/', 'a[href="/campus-heroes"]', '/campus-heroes', '.heroes-showcase'],
  ['Notification bell', '/', '.header-links a[href="/notifications"]', '/notifications', 'main h1'],
  ['Account', '/', '.header-links a[href="/profile"]', '/profile', 'button.account-button'],
  ['Dock home', '/profile', '.dock a[href="/"]', '/', 'main .capsule'],
  ['Dock gallery', '/', '.dock a[href="/found-items"]', '/found-items', 'main h1'],
  ['Dock reports', '/', '.dock a[href="/my-reports"]', '/my-reports', '.campus-signin'],
  ['Dock help', '/', '.dock a[href="/help"]', '/help', 'input[aria-label="Ask FINN"]'],
  ['Profile reports', '/profile', 'nav[aria-label="Account links"] a[href="/my-reports"]', '/my-reports', '.campus-signin'],
  ['Profile notifications', '/profile', 'nav[aria-label="Account links"] a[href="/notifications"]', '/notifications', 'main h1'],
  ['Profile avatar', '/profile', 'nav[aria-label="Account links"] a[href="/avatar"]', '/avatar', 'main h1'],
  ['Profile settings', '/profile', 'nav[aria-label="Account links"] a[href="/settings"]', '/settings', 'main h1'],
  ['Profile help', '/profile', 'nav[aria-label="Account links"] a[href="/help"]', '/help', 'input[aria-label="Ask FINN"]'],
  ['Back home', '/profile', 'a.back-link[href="/"]', '/', 'main .capsule'],
  ['Dynamic Bar', '/', '.dyn-trigger', null, '.dyn-panel .support-ask input'],
]
const browser = await chromium.launch({ channel: 'chrome' })
const titles = { '/': ['lostsomething?'], '/lost': ['lost', 'whatdidyoulose?'], '/found': ['found', 'whatdidyoufind?'],
  '/found-items': ['founditems'], '/campus-heroes': ['campusheroes.'], '/notifications': ['notifications'],
  '/profile': ['yourprofile'], '/my-reports': ['myreports'], '/help': ['help&support'], '/avatar': ['youravatar'], '/settings': ['settings'] }
const evidence = { label, live, scope: live ? 'Signed-out live browser; no writes or authentication performed' : 'Isolated actual application, disposable PostgreSQL, no hosted provider calls',
  apiDelayMs: delay, cacheCaveat: delay ? 'API interception disables browser HTTP cache; warm-assets means a prior document visit, not a verified cache hit' : 'Warm assets: target previously visited in this browser context',
  initialServerCondition: 'Not forced; cold browser cache is distinct from cold server', initialLoads: [], samples: [] }
try {
  for (const mobile of [false, true]) {
    for (const warm of [false, true]) {
      for (const [name, from, selector, to, ready] of cases.filter(([name]) => !primary ||
        ['Lost', 'Found', 'Found items', 'Account', 'Profile settings', 'Dynamic Bar'].includes(name))) {
        const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 }, isMobile: mobile, hasTouch: mobile })
        const page = await context.newPage()
        const requests = []
        const starts = new Map()
        page.on('request', request => starts.set(request, performance.now()))
        page.on('response', response => {
          const url = new URL(response.url())
          if (url.origin === origin && url.pathname.startsWith('/api/')) requests.push({ path: url.pathname, status: response.status(), ms: Math.round(performance.now() - starts.get(response.request())) })
        })
        await page.addInitScript(() => {
          localStorage.setItem('finn:opening-seen', '1')
          globalThis.document.addEventListener('click', () => { globalThis.finnNavigationClick = performance.now() }, true)
        })
        if (delay) await page.route('**/api/**', async route => { await new Promise(resolve => setTimeout(resolve, delay)); await route.continue() })
        const sample = { name, mobile, cache: warm ? 'warm-assets' : 'cold-assets' }
        try {
          if (warm && to) { await page.goto(origin + to); await page.locator('main h1').waitFor() }
          const start = performance.now()
          await page.goto(origin + from, { timeout: 120000, waitUntil: 'domcontentloaded' })
          await page.locator('a[aria-label="FINN home"]').waitFor({ timeout: 120000 })
          await page.locator('main h1').waitFor({ timeout: 120000 })
          if (!evidence.initialLoads.length) evidence.initialLoads.push({ device: 'desktop', ms: Math.round(performance.now() - start),
            platformInterstitialSeen: await page.locator('body').innerText().then(text => /spinning|waking|deploying|service is starting/i.test(text)) })
          const control = page.locator(selector).filter({ visible: true }).first()
          await control.waitFor({ timeout: 20000 })
          requests.length = 0
          const action = performance.now()
          await control.click({ timeout: 15000 })
          if (to) await page.waitForURL(url => url.pathname === to, { timeout: 20000 })
          sample.urlMs = Math.round(performance.now() - action)
          if (to) await page.waitForFunction(expected => expected.includes(globalThis.document.querySelector('main h1')?.textContent.replace(/\s+/g, '').toLowerCase()), titles[to], { timeout: 20000 })
          else await page.locator('.dyn-panel[open]').waitFor({ timeout: 20000 })
          sample.headingMs = Math.round(await page.evaluate(() => performance.now() - globalThis.finnNavigationClick))
          await page.locator(ready).first().waitFor({ timeout: 20000 })
          sample.readyMs = Math.round(await page.evaluate(() => performance.now() - globalThis.finnNavigationClick))
          sample.api = [...requests]
        } catch (error) { sample.error = error.name; sample.api = [...requests] }
        evidence.samples.push(sample)
        console.log(JSON.stringify(sample))
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
  await fixture?.close()
  await mkdir('test-results/navigation', { recursive: true })
  await writeFile(`test-results/navigation/${label}.json`, JSON.stringify(evidence, null, 2))
}
