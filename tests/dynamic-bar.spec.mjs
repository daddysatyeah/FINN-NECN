import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { accounts, localReviewer, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'
import { decodeQrImage } from '../server/signature-qr.ts'

const bar = (page) => page.locator('.dyn-widget')
const status = (page) => bar(page).locator('.dyn-status')

async function signIn(context, fixture, account) {
  const value = await fixture.session(account)
  await context.addCookies([{ name: 'finn_session', value, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
  return value
}

async function challenge(page) {
  await page.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ contentType: 'application/javascript', body:
    'window.turnstile={render(node,o){o.callback("report-fixture-"+crypto.randomUUID());return "test"},remove(){}}' }))
}

async function approve(page, title) {
  await page.getByRole('button', { name: title, exact: true }).click()
  await page.getByRole('img', { name: /^Submitted photo/ }).evaluate((image) => image.decode())
  await page.getByLabel('Decision').selectOption('approve')
  await page.getByLabel('Reason', { exact: true }).fill('Reviewed the synthetic object photo and its public fields.')
  await page.getByRole('checkbox', { name: /I inspected every photo/ }).check()
  await page.getByRole('button', { name: 'Save decision' }).click()
  await expect(page.getByText('Report published.', { exact: true })).toBeVisible()
}

async function capture(page, name) {
  const folder = process.env.FINN_DYNAMIC_ARTIFACTS
  if (!folder) return
  await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
  const image = await page.screenshot({ animations: 'disabled' })
  const { width } = await sharp(image).metadata()
  const label = Buffer.from(`<svg width="${width}" height="28"><rect width="100%" height="100%" fill="#161616"/><text x="12" y="18" font-family="Arial" fill="white" font-size="12">ISOLATED FINN TEST · SYNTHETIC DATA</text></svg>`)
  await sharp(image).extend({ top: 28, bottom: 0, left: 0, right: 0, background: '#161616' })
    .composite([{ input: label, top: 0, left: 0 }]).png().toFile(join(folder, name + '.png'))
}

test('publication feedback follows real submission and review and never replays on hydration', async ({ browser }) => {
  test.setTimeout(55_000)
  const fixture = await startReportingFixture({ localReview: true })
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })
  const reviewContext = await browser.newContext({ reducedMotion: 'reduce' })
  try {
    await signIn(phone, fixture, accounts.a)
    await signIn(reviewContext, fixture, localReviewer)
    const page = await phone.newPage()
    await challenge(page)
    await page.goto(fixture.origin + '/lost?state=complaint')
    await expect(status(page)).toHaveCount(0)
    await expect(page.getByText('Examples', { exact: true })).toHaveCount(0)
    const name = page.getByLabel('Item name')
    await name.fill('Fixture solar calculator')
    await expect(bar(page)).toBeHidden()
    await page.locator('input[type=file]').last().setInputFiles({ name: 'fixture.png', mimeType: 'image/png', buffer: await samplePhoto() })
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByRole('checkbox', { name: /I agree to share these photos/ }).check()
    await page.getByRole('button', { name: 'Register complaint' }).click()
    await expect(page.getByRole('heading', { name: 'Complaint submitted. Under review.' })).toBeVisible()
    await expect(status(page)).toContainText('Complaint under review.')
    await expect(status(page)).not.toContainText('Fixture solar calculator')
    await expect(page.getByRole('img', { name: 'Missing-item poster' })).toHaveCount(0)
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 })
      const [capsule, back] = await Promise.all([
        status(page).boundingBox(), page.getByRole('link', { name: 'Back', exact: true }).boundingBox(),
      ])
      expect(capsule.x).toBeGreaterThan(back.x + back.width)
    }
    await capture(page, 'actual-held-mobile')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Complaint submitted. Under review.' })).toBeVisible()
    await expect(status(page)).toHaveCount(0)
    await page.getByRole('button', { name: 'Refresh review status' }).click()
    await expect(page.getByText('Review status has not changed.')).toBeVisible()
    await expect(status(page)).toHaveCount(0)

    const reviewer = await reviewContext.newPage()
    await reviewer.goto(fixture.origin + '/review')
    await approve(reviewer, 'Photo review · Fixture solar calculator')
    await page.getByRole('button', { name: 'Refresh review status' }).click()
    await expect(page.getByRole('heading', { name: 'Complaint registered.' })).toBeVisible()
    await expect(status(page)).toContainText('Complaint registered.')
    await capture(page, 'actual-published-mobile')
    await status(page).getByRole('link', { name: 'My reports' }).click()
    await expect(page.getByRole('heading', { name: 'My reports' })).toBeVisible()
    await expect(status(page)).toHaveCount(0)
  } finally { await Promise.all([phone.close(), reviewContext.close()]); await fixture.close() }
})

test('tag save and QR response publish only confirmed feedback', async ({ browser }) => {
  test.setTimeout(55_000)
  const fixture = await startReportingFixture({ activity: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce', acceptDownloads: true })
  try {
    await fixture.db.exec(await readFile(new URL('../db/migrations/0021_phase_096_personal_tags.sql', import.meta.url), 'utf8'))
    await signIn(context, fixture, accounts.a)
    const page = await context.newPage()
    await page.goto(fixture.origin + '/finn-tags')
    await page.getByLabel('Private item label').fill('Fixture-only tag label')
    await page.getByRole('button', { name: 'Create tag' }).click()
    await expect(status(page)).toContainText('Tag created')
    await expect(status(page)).not.toContainText('Fixture-only tag label')
    await capture(page, 'actual-tag-desktop')
    await page.getByRole('button', { name: 'View QR' }).click()
    await page.getByRole('radio', { name: 'Compact Edition' }).check()
    const request = '**/api/me/tags/*/art?*download=1*'
    await page.route(request, (route) => route.fulfill({ status: 503, json: { error: 'fixture_unavailable' } }))
    await page.getByRole('link', { name: 'Download PNG' }).click()
    await expect(page.getByText('The QR couldn’t be downloaded. Try again.')).toBeVisible()
    await expect(status(page)).not.toContainText('QR ready')
    await page.unroute(request)
    const download = page.getByRole('link', { name: 'Download PNG' })
    await expect(download).toBeEnabled()
    const response = page.waitForResponse((result) => result.url().includes('style=compact&download=1'))
    const starting = page.waitForEvent('download', { timeout: 18000 }).catch(() => null)
    await download.click()
    expect((await response).status()).toBe(200)
    const result = await starting
    expect(result).not.toBeNull()
    expect(result.suggestedFilename()).toBe('FINN-tag-compact.png')
    const scanned = await decodeQrImage(await readFile(await result.path()))
    expect(scanned.jsQR).toBe(scanned.zxing)
    expect(scanned.jsQR).toMatch(/\/tag\/[A-Za-z0-9_-]{24}$/)
    await expect(status(page)).toContainText('QR ready. Download requested.')
    await capture(page, 'actual-qr-desktop')
  } finally { await context.close(); await fixture.close() }
})

test('recovery feedback requires both confirmations and remains local to the action', async ({ browser }) => {
  test.setTimeout(65_000)
  const fixture = await startReportingFixture({ localReview: true })
  const [finderContext, claimantContext, reviewContext] = await Promise.all(Array.from({ length: 3 }, () =>
    browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })))
  try {
    const session = await signIn(finderContext, fixture, accounts.a)
    await signIn(claimantContext, fixture, accounts.b)
    await signIn(reviewContext, fixture, localReviewer)
    const saved = await fixture.submit(session, reportInput('found', { name: 'Fixture return calculator', location: 'Library', custody: 'Library desk', photoConsent: true }), [await samplePhoto()])
    const reviewer = await reviewContext.newPage()
    await reviewer.goto(fixture.origin + '/review')
    await approve(reviewer, 'Photo review · Fixture return calculator')
    const response = await finderContext.request.get(fixture.origin + '/api/me/reports/submissions/' + saved.key)
    const receipt = await response.json()
    expect(receipt.publicationState).toBe('published')
    const url = fixture.origin + '/reports/' + receipt.publicSlug
    const claimant = await claimantContext.newPage()
    await challenge(claimant)
    await claimant.goto(url + '?action=claim')
    await claimant.getByLabel('Describe your item').fill('Synthetic ownership evidence supplied privately')
    await claimant.getByRole('button', { name: 'Submit claim' }).click()
    await expect(claimant.getByText('Pending verification', { exact: true })).toBeVisible()
    const finder = await finderContext.newPage()
    await finder.goto(url)
    await finder.getByRole('button', { name: 'Approve for handover' }).click()
    await finder.getByRole('button', { name: 'Get handover code' }).click()
    const code = (await finder.locator('.handover-code strong').textContent()).trim()
    await finder.getByRole('button', { name: 'I handed the item back' }).click()
    await expect(finder.getByText('Your confirmation was recorded.')).toBeVisible()
    await expect(status(finder)).toHaveCount(0)
    await claimant.getByRole('button', { name: 'Refresh status' }).click()
    await claimant.getByLabel('Handover code').fill(code)
    await claimant.getByRole('button', { name: 'Confirm receipt with code' }).click()
    await expect(claimant.getByText('Recovered', { exact: true })).toBeVisible()
    await expect(status(claimant)).toContainText('Item recovered.')
    await expect(status(claimant)).not.toContainText('Fixture return calculator')
    await capture(claimant, 'actual-recovered-desktop')
    await finder.reload()
    await expect(finder.getByText('Recovered', { exact: true })).toBeVisible()
    await expect(status(finder)).toHaveCount(0)
  } finally { await Promise.all([finderContext, claimantContext, reviewContext].map((item) => item.close())); await fixture.close() }
})
