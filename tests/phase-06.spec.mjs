import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { generateVAPIDKeys } from 'web-push'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

const key = generateVAPIDKeys().publicKey

async function signIn(context, fixture, user) {
  await context.addCookies([{ name: 'finn_session', value: user, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
}

async function realRecovery(fixture, finder, claimant) {
  const found = await fixture.submit(finder, reportInput('found', {
    name: 'Fixture pencil case', location: 'Library', custody: 'Reception',
  }), [await samplePhoto()])
  const lost = await fixture.submit(claimant, reportInput('lost', { name: 'Fixture lost pencil case' }))
  const slug = await fixture.allowFixturePublication(found.key)
  const prefix = fixture.origin + '/api/me/found/' + slug
  const form = new FormData()
  form.set('claim', JSON.stringify({ detail: 'Inside zipper fixture', lostSlug: lost.receipt.publicSlug }))
  const response = await fetch(prefix + '/claims', { method: 'POST', body: form,
    headers: { Origin: fixture.origin, Cookie: 'finn_session=' + claimant, 'Idempotency-Key': randomUUID(),
      'X-Finn-Turnstile': 'report-fixture-' + randomUUID() } })
  expect(response.status).toBe(201)
  const data = await (await fetch(prefix, { headers: { Cookie: 'finn_session=' + finder } })).json()
  for (const [who, action, version] of [[finder, 'start', 1], [finder, 'confirm', 2], [claimant, 'confirm', 2]]) {
    const result = await fetch(`${prefix}/claims/${data.claims[0].id}/review`, { method: 'POST',
      headers: { Origin: fixture.origin, Cookie: 'finn_session=' + who, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, version }) })
    expect(result.status).toBe(200)
  }
}

test('real profile stats, report tabs and consented Campus Heroes are accessible on mobile and desktop', async ({ browser }) => {
  test.setTimeout(65_000)
  const fixture = await startReportingFixture({ activity: true, pushPublicKey: key })
  const owner = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  const guest = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  try {
    const [finder, claimant] = await Promise.all([fixture.session(accounts.a), fixture.session(accounts.b)])
    await realRecovery(fixture, finder, claimant)
    await signIn(owner, fixture, finder)
    const personal = await owner.newPage()
    const publicPage = await guest.newPage()
    await personal.goto(fixture.origin + '/profile')
    await expect(personal.getByRole('heading', { name: 'Fixture Student A' })).toBeVisible()
    await expect(personal.locator('.profile-stats dd')).toHaveText(['0', '1', '1'])
    await expect(personal.getByRole('heading', { name: 'Recovery history' })).toBeVisible()
    await expect(personal.getByRole('link', { name: 'Fixture pencil case' })).toBeVisible()
    expect(await personal.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    await personal.getByRole('link', { name: 'My reports', exact: true }).first().click()
    await expect(personal.getByText('No lost reports yet.')).toBeVisible()
    await personal.getByRole('link', { name: 'Found', exact: true }).click()
    await expect(personal.getByRole('link', { name: 'Fixture pencil case' })).toBeVisible()
    await personal.getByRole('link', { name: 'Claims', exact: true }).click()
    await expect(personal.getByText('No claims yet.')).toBeVisible()

    await publicPage.goto(fixture.origin + '/campus-heroes')
    await expect(publicPage.getByText('No heroes yet.')).toBeVisible()
    await personal.goto(fixture.origin + '/avatar')
    await personal.getByLabel('Show my avatar on Campus Heroes when eligible').check()
    await personal.getByRole('button', { name: 'Save preferences', exact: true }).click()
    await expect(personal.getByText('Preferences saved.')).toBeVisible()
    await publicPage.reload()
    await expect(publicPage.locator('.hero-entry').getByText('Campus Hero', { exact: true })).toBeVisible()
    await expect(publicPage.getByText('Fixture Student A')).toHaveCount(0)
    await personal.getByLabel('Show my full name on Campus Heroes').check()
    await personal.getByRole('button', { name: 'Save preferences', exact: true }).click()
    await expect(personal.getByText('Preferences saved.')).toBeVisible()
    await publicPage.reload()
    await expect(publicPage.locator('.hero-entry').getByText('Fixture Student A')).toBeVisible()
    await expect(publicPage.getByText('Fixture Student B')).toHaveCount(0)
    expect(await publicPage.evaluate(() => document.documentElement.scrollWidth)).toBe(1440)
  } finally {
    await Promise.all([owner.close(), guest.close()])
    await fixture.close()
  }
})

test('browser permission states and subscription controls work with a simulated PushManager', async ({ browser }) => {
  test.setTimeout(55_000)
  const fixture = await startReportingFixture({ activity: true, pushPublicKey: key })
  const enabled = await browser.newContext({ viewport: { width: 320, height: 760 }, reducedMotion: 'reduce' })
  const denied = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const ios = await browser.newContext({ viewport: { width: 390, height: 844 }, userAgent: 'Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Safari/605.1.15' })
  try {
    const session = await fixture.session(accounts.a)
    await fixture.submit(session, reportInput('lost', { name: 'Fixture campus umbrella' }))
    const payload = { endpoint: 'https://fcm.googleapis.com/fcm/send/' + randomUUID(), expirationTime: null,
      keys: { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') } }
    await enabled.addInitScript((data) => {
      let permission = 'default'
      let current = null
      Object.defineProperty(Notification, 'permission', { configurable: true, get: () => permission })
      Notification.requestPermission = async () => { permission = 'granted'; return permission }
      PushManager.prototype.getSubscription = async () => current
      PushManager.prototype.subscribe = async (options) => {
        if (!options.userVisibleOnly || !options.applicationServerKey.byteLength) throw new Error()
        current = { expirationTime: null, toJSON: () => data, unsubscribe: async () => { current = null; return true } }
        return current
      }
    }, payload)
    await denied.addInitScript(() => Object.defineProperty(Notification, 'permission', { configurable: true, value: 'denied' }))
    const page = await enabled.newPage()
    await page.goto(fixture.origin + '/notifications')
    await page.getByRole('button', { name: 'Enable alerts' }).click()
    await expect(page.getByText('Browser notifications are on for this browser.')).toBeVisible()
    const active = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL)
    expect(new URL(active).pathname).toBe('/finn-push.js')
    await page.getByRole('link', { name: 'Lost alerts' }).click()
    await expect(page.getByRole('link', { name: 'New lost complaint' })).toBeVisible()
    await page.getByRole('link', { name: 'Matches', exact: true }).click()
    await expect(page.getByText('Automatic match alerts are off.')).toBeVisible()
    await page.getByRole('button', { name: 'Turn off browser alerts' }).click()
    await expect(page.getByText('Browser alerts are off for this browser.')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)

    const blocked = await denied.newPage()
    await blocked.goto(fixture.origin + '/notifications')
    await expect(blocked.getByText(/Notifications are blocked/)).toBeVisible()
    await expect(blocked.getByRole('link', { name: 'New lost complaint' })).toBeVisible()
    await expect(blocked.getByRole('button', { name: 'Enable alerts' })).toHaveCount(0)
    const apple = await ios.newPage()
    await apple.goto(fixture.origin + '/notifications')
    await expect(apple.getByText(/add FINN to your Home Screen/)).toBeVisible()
    const manifest = await (await apple.request.get(fixture.origin + '/manifest.webmanifest')).json()
    expect(manifest.display).toBe('standalone')
  } finally {
    await Promise.all([enabled.close(), denied.close(), ios.close()])
    await fixture.close()
  }
})
