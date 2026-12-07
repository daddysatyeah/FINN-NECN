import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import jsQR from 'jsqr'
import sharp from 'sharp'
import { accounts, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

const screenshots = 'test-results/phase-03'
let fixture
let photo

test.beforeAll(async () => {
  fixture = await startReportingFixture({ recovery: true })
  photo = await samplePhoto()
  await mkdir(screenshots, { recursive: true })
})
test.afterAll(async () => { await fixture?.close() })

async function signInFixture(page, account) {
  const value = await fixture.session(account)
  await page.context().addCookies([{ name: 'finn_session', value, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
}

async function interceptChallenge(page) {
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `window.turnstile = {
      render(_node, options) {
        if (options.appearance !== 'interaction-only') throw new Error('Unexpected Turnstile appearance')
        options.callback('report-fixture-' + crypto.randomUUID())
        return 'fixture'
      },
      remove() {}
    }`,
  }))
}

async function attach(page, count = 1) {
  await page.locator('input[type=file]').last().setInputFiles(
    Array.from({ length: count }, (_, index) => ({ name: `calculator-${index}.png`, mimeType: 'image/png', buffer: photo })),
  )
}

async function screenshot(page, name) {
  await page.evaluate(() => document.fonts.ready.then(() => true))
  await page.screenshot({ path: `${screenshots}/${name}.png`, animations: 'disabled', fullPage: true })
}

async function scanDownload(page, filename, width, height, publicUrl) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: 'Download poster' }).click()])
  const png = await readFile(await download.path())
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  expect([info.width, info.height]).toEqual([width, height])
  const scan = jsQR(new Uint8ClampedArray(data), info.width, info.height)
  expect(scan?.data).toBe(publicUrl)
  await writeFile(`${screenshots}/${filename}.png`, png)
}

test('Lost step two discloses the actual fields when asked and preserves the draft', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(fixture.origin + '/lost')
  await page.getByLabel('Item name').fill('Black calculator')
  await page.getByLabel('Describe your item').fill('Matte cover and a slide case')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Where did you last see it?').fill('Study room')
  const line = page.locator('.lost-privacy-line')
  await expect(line.getByText('Personal details stay private.', { exact: true })).toBeVisible()
  await expect(line.locator('svg')).toHaveCount(2)
  await expect(page.getByText('What will be public?', { exact: true })).toHaveCount(0)
  const info = line.getByRole('button', { name: 'Report privacy details', exact: true })
  const panelId = await info.getAttribute('aria-controls')
  expect(panelId).toBeTruthy()
  const disclosure = page.locator('.lost-privacy .privacy-preview')
  await expect(disclosure).toHaveAttribute('id', panelId)
  await expect(info).toHaveAttribute('aria-expanded', 'false')
  await expect(disclosure).toBeHidden()
  await page.keyboard.press('Tab')
  await expect(info).toBeFocused()
  await expect(info).toHaveCSS('outline-style', 'solid')
  await page.keyboard.press('Enter')
  await expect(info).toHaveAttribute('aria-expanded', 'true')
  await expect(disclosure.getByText('Black calculator')).toBeVisible()
  await expect(disclosure.getByText('Matte cover and a slide case')).toBeVisible()
  await expect(disclosure.getByText('Study room')).toBeVisible()
  await expect(disclosure.getByText('Account details, including your name, email and roll number.')).toBeVisible()
  await expect(disclosure.getByText('Leave names, home addresses and contact details out of the public fields.')).toBeVisible()
  await expect(info).toBeFocused()
  await screenshot(page, 'lost-privacy-expanded-desktop')
  await page.keyboard.press('Space')
  await expect(info).toHaveAttribute('aria-expanded', 'false')
  await expect(disclosure).toBeHidden()
  await expect(page.getByLabel('Where did you last see it?')).toHaveValue('Study room')

  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    const box = await info.boundingBox()
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(await line.locator('p').evaluate((text) => {
      const range = document.createRange()
      range.selectNodeContents(text)
      return range.getClientRects().length
    })).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await info.click()
    await expect(disclosure.getByText('Study room')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await info.click()
    await expect(disclosure).toBeHidden()
  }
  await screenshot(page, 'lost-privacy-collapsed-mobile')
  await expect(page.getByLabel('Where did you last see it?')).toHaveValue('Study room')
})

test('photo-only complaint stays held, then exports two scannable posters after fixture approval', async ({ page }) => {
  await fixture.clearCounters()
  await signInFixture(page, accounts.a)
  await interceptChallenge(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(fixture.origin + '/lost')
  await expect(page.getByRole('heading', { name: 'What did you lose?' })).toBeVisible()
  await screenshot(page, 'lost-form-desktop')
  await page.getByRole('button', { name: 'Continue' }).click()
  await expect(page.getByRole('alert')).toHaveText('Add an item name or a reference photo.')
  await attach(page)
  await expect(page.getByRole('img', { name: 'Selected photo 1' })).toBeVisible()
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Where did you last see it?').fill('Study room, second floor')
  await page.setViewportSize({ width: 390, height: 844 })
  const [saved] = await Promise.all([
    page.waitForResponse((response) => response.url() === fixture.origin + '/api/reports'),
    page.getByRole('button', { name: 'Register complaint' }).click(),
  ])
  expect(saved.status()).toBe(201)
  const key = saved.request().headers()['idempotency-key']
  await expect(page.getByRole('heading', { name: 'Complaint submitted. Under review.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Download poster' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Open public complaint' })).toHaveCount(0)
  await screenshot(page, 'held-complaint-mobile')

  const slug = await fixture.allowFixturePublication(key, { photo: true })
  const publicUrl = fixture.origin + '/reports/' + slug
  await page.reload()
  await expect(page.getByRole('heading', { name: 'Complaint registered.' })).toBeVisible()
  await expect(page.getByRole('img', { name: 'Missing-item poster' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Share this in your groups.' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open public complaint' })).toHaveAttribute('href', publicUrl)
  await screenshot(page, 'published-complaint-mobile')
  await scanDownload(page, 'exported-story', 1080, 1920, publicUrl)
  await page.getByRole('radio', { name: 'Post 4:5' }).check()
  await scanDownload(page, 'exported-post', 1080, 1350, publicUrl)
  await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false }))
  await page.getByRole('button', { name: 'Share poster' }).click()
  await expect(page.getByText('Download the poster and copy the public link to share.')).toBeVisible()
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true })
    Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
      const file = files[0]
      const png = new DataView(await file.arrayBuffer())
      window.sharedPoster = [file.type, png.getUint32(16), png.getUint32(20)]
    } })
  })
  await page.getByRole('button', { name: 'Share poster' }).click()
  await expect.poll(() => page.evaluate(() => window.sharedPoster)).toEqual(['image/png', 1080, 1350])
  const row = await fixture.db.query('select id from finn.reports where public_slug = $1', [slug])
  await fixture.db.query("update finn.reports set recovery_state = 'recovered' where id = $1", [row.rows[0].id])
  await page.goto(publicUrl)
  await expect(page.getByText('Recovered', { exact: true })).toBeVisible()
})

test('found flow keeps the draft after a failed upload and shows appreciation only after save', async ({ page }) => {
  await fixture.clearCounters()
  await signInFixture(page, accounts.b)
  await interceptChallenge(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(fixture.origin + '/found')
  await page.getByLabel('Item name').fill('Black calculator')
  await attach(page, 2)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Where did you find it?').fill('Staircase by the library')
  await page.getByLabel('Currently kept at').fill('Library reception')
  await page.getByLabel('Private identifying detail').fill('Synthetic mark under the cover')
  await screenshot(page, 'found-review-mobile')
  fixture.failUploadAfter(2)
  const [failed] = await Promise.all([
    page.waitForResponse((response) => response.url() === fixture.origin + '/api/reports'),
    page.getByRole('button', { name: 'Report item' }).click(),
  ])
  expect(failed.status()).toBe(502)
  await expect(page.getByRole('heading', { name: 'Thank you.' })).toHaveCount(0)
  await expect(page.getByRole('alert')).toHaveText('Your photos could not be uploaded. Try again.')
  await expect(page.getByLabel('Currently kept at')).toHaveValue('Library reception')
  await page.reload()
  await expect(page.getByLabel('Currently kept at')).toHaveValue('Library reception')
  await page.getByRole('button', { name: 'Report item' }).click()
  await expect(page.getByRole('heading', { name: 'Thank you.' })).toBeVisible()
  await expect(page.getByText('Item submitted. Under review.')).toBeVisible()
  await screenshot(page, 'found-thanks-mobile')
})

test('guest draft resumes after sign-in and an uncertain response recovers the persisted report', async ({ page }) => {
  await fixture.clearCounters()
  await interceptChallenge(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(fixture.origin + '/lost')
  await page.getByLabel('Item name').fill('Blue water bottle')
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel('Where did you last see it?').fill('Bench beside the reading room')
  await page.getByRole('button', { name: 'Register complaint' }).click()
  await page.getByRole('link', { name: 'Continue with Google' }).click()
  await expect(page).toHaveURL(/\/profile\?next=/)
  await signInFixture(page, accounts.c)
  await page.goto(fixture.origin + '/lost')
  await expect(page.getByLabel('Where did you last see it?')).toHaveValue('Bench beside the reading room')
  let attempts = 0
  await page.route('**/api/reports', async (route) => {
    attempts += 1
    const result = await route.fetch()
    expect(result.status()).toBe(201)
    await route.abort()
  })
  await page.getByRole('button', { name: 'Register complaint' }).click()
  await expect(page.getByRole('alert')).toHaveText('The save could not be confirmed. Try again.')
  await expect(page.getByRole('heading', { name: 'Complaint registered.' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Register complaint' }).click()
  await expect(page.getByRole('heading', { name: 'Complaint registered.' })).toBeVisible()
  expect(attempts).toBe(1)
})

test('ordinary mobile photo save stays private and the owner can withdraw it from review', async ({ page }) => {
  await fixture.clearCounters()
  await signInFixture(page, accounts.a)
  await interceptChallenge(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(fixture.origin + '/lost')
  await attach(page)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByRole('checkbox', { name: /I agree to share these photos/ }).check()
  await page.getByRole('button', { name: 'Register complaint' }).click()
  await expect(page.getByRole('heading', { name: 'Complaint submitted. Under review.' })).toBeVisible()
  await expect(page.getByText('Your report stays private during review.')).toBeVisible()
  await page.getByRole('link', { name: 'View review status' }).click()
  const latest = page.locator('.moderation-decision').first()
  await expect(latest).toContainText('Keep people, documents, screens and private details out of every photo.')
  await latest.getByText('Withdraw report', { exact: true }).click()
  await latest.getByRole('button', { name: 'Confirm withdrawal' }).click()
  await expect(page.getByRole('status')).toHaveText('Report withdrawn. You can submit a corrected report.')
  await page.goto(fixture.origin + '/lost')
  await expect(page.getByRole('heading', { name: 'Report withdrawn.' })).toBeVisible()
  await page.getByRole('button', { name: 'Report another item' }).click()
  await expect(page.getByLabel('Item name')).toHaveValue('')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('signing in outside the report flow leaves the guest draft scoped to the browser guest', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto(fixture.origin + '/lost')
  await page.getByLabel('Item name').fill('Guest draft blue umbrella')
  await page.getByRole('button', { name: 'Continue' }).click()
  await signInFixture(page, accounts.b)
  await page.goto(fixture.origin + '/lost')
  await expect(page.getByLabel('Item name')).toHaveValue('')
  await page.context().clearCookies()
  await page.goto(fixture.origin + '/lost')
  await page.getByText('Discard draft', { exact: true }).click()
  await page.getByRole('button', { name: 'Clear draft from this device' }).click()
  await expect(page.getByLabel('Item name')).toHaveValue('')
  await page.reload()
  await expect(page.getByLabel('Item name')).toHaveValue('')
})

test('report forms stay within the viewport at mobile, tablet and desktop widths', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const width of [320, 375, 390, 768, 1280, 1440]) {
    await page.setViewportSize({ width, height: 820 })
    for (const [kind, heading] of [['lost', 'What did you lose?'], ['found', 'What did you find?']]) {
      await page.goto(fixture.origin + '/' + kind)
      await expect(page.getByRole('heading', { name: heading })).toBeVisible()
      await expect(page.getByRole('button', { name: 'Continue' })).toBeVisible()
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  }
})
