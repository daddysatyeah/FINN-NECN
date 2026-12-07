import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { devices, expect, test } from '@playwright/test'
import sharp from 'sharp'
import { servePage } from '../server/static.ts'
import { accounts, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

const settings = '/install-and-share'

async function appOrigin(page, fixture, route = '/') {
  await page.goto(fixture.origin + route)
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
  await page.reload()
  await page.waitForFunction(() => !!navigator.serviceWorker.controller)
}

test('optional install UI, iOS guidance and no repeat curtain in standalone mode', async ({ browser }) => {
  const fixture = await startReportingFixture()
  const desktop = await browser.newContext()
  const phone = await browser.newContext({ ...devices['iPhone 13'], defaultBrowserType: 'chromium' })
  try {
    const page = await desktop.newPage()
    await page.goto(fixture.origin + '/settings')
    await page.getByRole('link', { name: 'Install and share FINN', exact: true }).click()
    await expect(page).toHaveURL(fixture.origin + settings)
    await page.evaluate(() => {
      window.installPressed = 0
      const event = new Event('beforeinstallprompt', { cancelable: true })
      Object.assign(event, { prompt: async () => { window.installPressed += 1 }, userChoice: Promise.resolve({ outcome: 'dismissed' }) })
      window.dispatchEvent(event)
    })
    expect(await page.evaluate(() => window.installPressed)).toBe(0)
    await page.getByRole('button', { name: 'Install app' }).click()
    expect(await page.evaluate(() => window.installPressed)).toBe(1)
    await expect(page.getByText('Installation dismissed. You can keep using FINN here.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0)
    const mobile = await phone.newPage()
    await mobile.goto(fixture.origin + settings)
    await expect(mobile.getByText(/Open FINN in Safari.*Add to Home Screen/)).toBeVisible()
    for (const width of [320, 375, 390, 768]) {
      await mobile.setViewportSize({ width, height: 844 })
      expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await mobile.addInitScript(() => Object.defineProperty(navigator, 'standalone', { configurable: true, value: true }))
    await mobile.goto(fixture.origin)
    await expect(mobile.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
    await expect(mobile.locator('.opening')).toHaveCount(0)
    await mobile.goto(fixture.origin + settings)
    await expect(mobile.getByText('FINN is open as an installed app.')).toBeVisible()
  } finally { await Promise.all([desktop.close(), phone.close()]); await fixture.close() }
})

test('invite share and copy use the canonical URL while local QR stays labeled', async ({ browser }) => {
  const fixture = await startReportingFixture()
  const context = await browser.newContext({ acceptDownloads: true, serviceWorkers: 'block' })
  try {
    const page = await context.newPage()
    await page.goto(fixture.origin + settings)
    await expect(page.getByText('Local preview. Public invitations require an approved HTTPS deployment.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Copy link' })).toHaveCount(0)
    await expect(page.getByRole('img', { name: 'Campus QR for the local FINN preview' })).toBeVisible()
    await page.getByRole('radio', { name: 'Electric Blue' }).check()
    const downloading = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download SVG' }).click()
    expect((await downloading).suggestedFilename()).toBe('FINN-campus-blue.svg')
    await expect(page.locator('.dyn-status')).toHaveText(/QR ready. Download requested./)

    await page.route('**/api/public/campus-invite', (route) => route.fulfill({ json: { kind: 'public', url: 'https://finn.example.org/' } }))
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
      Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => {
        if (window.shareCancelled) throw new DOMException('Canceled', 'AbortError')
        window.sentInvite = data
      } })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        async writeText(value) { if (window.clipboardDenied) throw new DOMException('Blocked'); window.copiedInvite = value },
      } })
    })
    await page.reload()
    await expect(page.getByRole('textbox', { name: 'Invite link' })).toHaveValue('https://finn.example.org/')
    await page.evaluate(() => { window.shareCancelled = true })
    await page.getByRole('button', { name: 'Share link' }).click()
    await expect(page.locator('.dyn-status')).toHaveCount(0)
    await page.evaluate(() => { window.shareCancelled = false })
    await page.getByRole('button', { name: 'Share link' }).click()
    expect(await page.evaluate(() => window.sentInvite)).toMatchObject({ url: 'https://finn.example.org/', title: 'FINN · NECN Lost & Found' })
    await expect(page.locator('.dyn-status')).toHaveText('Share action accepted')
    await page.getByRole('button', { name: 'Copy link' }).click()
    await expect(page.getByText('Invite link copied.')).toBeVisible()
    await expect(page.locator('.dyn-status')).toHaveText('Link copied')
    expect(await page.evaluate(() => window.copiedInvite)).toBe('https://finn.example.org/')
    await page.evaluate(() => { window.clipboardDenied = true })
    await page.getByRole('button', { name: 'Copy link' }).click()
    await expect(page.getByText(/Couldn’t copy the link/)).toBeVisible()
  } finally { await context.close(); await fixture.close() }
})

test('a controlling worker leaves authenticated data and writes on the network and waits to update', async ({ browser }) => {
  test.setTimeout(65_000)
  const workerScript = await readFile('dist/finn-push.js', 'utf8')
  const build = JSON.parse(workerScript.split('\n', 1)[0].split(' = ')[1])
  const refreshed = 'updated-test-worker'
  let next = false
  const fixture = await startReportingFixture({ activity: true, pageProvider: async (url, request, response) => {
    if (url.pathname === '/finn-push.js' && next) {
      response.writeHead(200, { 'Content-Type': 'application/javascript', 'Cache-Control': 'no-store' })
        .end(workerScript.replace(build.version, refreshed))
    } else await servePage(url, request, response)
  } })
  const context = await browser.newContext()
  try {
    const session = await fixture.session(accounts.a)
    const mediaId = randomUUID()
    const key = 'finn-phase02/' + mediaId
    const photo = await sharp(await samplePhoto()).webp().toBuffer()
    await fixture.store.stageMedia(accounts.a, mediaId, key, photo)
    fixture.objects.set(key, photo)
    expect(await fixture.store.readyMedia(accounts.a, mediaId)).toBe(true)
    await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true }])
    const page = await context.newPage()
    await context.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ contentType: 'application/javascript',
      body: 'window.turnstile={render(n,o){o.callback("report-fixture-095-form");return "widget"},remove(){}}' }))
    await appOrigin(page, fixture, '/lost')
    await page.getByLabel('Item name').fill('Fixture yellow notebook')
    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByLabel('Where did you last see it?').fill('Fixture east hall')

    const sensitive = await page.evaluate(async (id) => {
      const session = await (await fetch('/api/session')).json()
      const media = await (await fetch('/api/media')).json()
      const photo = await fetch('/api/media/' + id)
      const moderation = await fetch('/api/me/moderation')
      return { signedIn: session.kind === 'member', moderation: moderation.status,
        mediaListed: Array.isArray(media.items), photoWasPrivate: photo.ok && photo.headers.get('Cache-Control').includes('private') }
    }, mediaId)
    expect(sensitive).toEqual({ signedIn: true, moderation: 200, mediaListed: true, photoWasPrivate: true })
    const inventory = await page.evaluate(async () => {
      const names = await caches.keys()
      return Promise.all(names.map(async (name) => ({ name, paths: (await (await caches.open(name)).keys()).map((req) => new URL(req.url).pathname) })))
    })
    expect(inventory).toHaveLength(1)
    expect(inventory[0].paths.length).toBeGreaterThan(0)
    expect(inventory[0].paths.every((path) => build.paths.includes(path))).toBe(true)

    next = true
    await page.evaluate(async () => { const worker = await navigator.serviceWorker.getRegistration(); await worker.update() })
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state === 'installed')
    await expect(page.getByLabel('Where did you last see it?')).toHaveValue('Fixture east hall')
    const saved = page.waitForResponse((response) => new URL(response.url()).pathname === '/api/reports' && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Register complaint' }).click()
    expect((await saved).status()).toBe(201)
    await expect(page.getByRole('heading', { name: 'Complaint registered.' })).toBeVisible()
    await page.goto(fixture.origin + settings)
    await expect(page.getByText(/An update is ready/)).toBeVisible()
    await context.setOffline(true)
    expect(await page.evaluate(async () => fetch('/api/session').then(() => true, () => false))).toBe(false)
    expect((await page.goto(fixture.origin + '/')).status()).toBe(503)
    await expect(page.getByRole('heading', { name: 'FINN is offline' })).toBeVisible()
    await context.setOffline(false)
    await page.goto(fixture.origin + '/profile')
    await page.getByRole('link', { name: 'Settings', exact: true }).click()
    await page.locator('summary').filter({ hasText: 'Account' }).click()
    await page.getByRole('button', { name: 'Sign out', exact: true }).click()
    await expect(page).toHaveURL(fixture.origin + '/profile')
    expect(await page.evaluate(async () => (await (await fetch('/api/session')).json()).kind)).toBe('guest')
    await page.close()

    const reopened = await context.newPage()
    await appOrigin(reopened, fixture)
    await expect.poll(() => reopened.evaluate(() => caches.keys())).toEqual(['finn-public-build-' + refreshed])
  } finally { await context.close(); await fixture.close() }
})
