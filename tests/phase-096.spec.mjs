import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { decodeQrImage } from '../server/signature-qr.ts'
import { createTag, samplePhoto, startTagFixture, tagAccounts } from './phase-096-fixture.mjs'

const notification = 'An item with your FINN Tag was reported'
const manager = '/finn-tags'
const label = 'Fixture only · engineering calculator'

async function signIn(context, fixture, account) {
  const value = await fixture.session(account)
  await context.addCookies([{ name: 'finn_session', value, url: fixture.origin, httpOnly: true }])
}

async function stubChallenge(page) {
  await page.route('https://challenges.cloudflare.com/**', (route) => route.fulfill({ contentType: 'application/javascript', body:
    'window.turnstile={render(node,o){o.callback("report-fixture-"+crypto.randomUUID());return "test"},remove(){}}' }))
}

async function capture(page, name) {
  const folder = process.env.FINN_096_ARTIFACTS
  if (!folder) return
  await page.evaluate(() => document.fonts.ready)
  const image = await page.screenshot({ fullPage: true, animations: 'disabled' })
  const { width } = await sharp(image).metadata()
  const label = Buffer.from(`<svg width="${width}" height="30"><rect width="100%" height="100%" fill="#161616"/><text x="12" y="20" font-family="sans-serif" fill="white" font-size="12">ISOLATED FINN TEST · SYNTHETIC ITEM</text></svg>`)
  await sharp(image).extend({ top: 30, bottom: 0, left: 0, right: 0, background: '#161616' })
    .composite([{ input: label, top: 0, left: 0 }]).png().toFile(join(folder, name + '.png'))
}

test('scan an exported tag, publish via authorized review and complete an ordinary mutual return', async ({ browser }) => {
  test.setTimeout(100_000)
  const fixture = await startTagFixture()
  const [ownerContext, finderContext, reviewerContext, guestContext] = await Promise.all([
    browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce' }),
    browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' }),
    browser.newContext({ reducedMotion: 'reduce' }), browser.newContext({ reducedMotion: 'reduce' }),
  ])
  const contexts = [ownerContext, finderContext, reviewerContext, guestContext]
  try {
    const [owner, finder, reviewer, guest] = await Promise.all(contexts.map((context) => context.newPage()))
    await Promise.all([signIn(ownerContext, fixture, tagAccounts.owner), signIn(reviewerContext, fixture, tagAccounts.reviewer),
      stubChallenge(finder), stubChallenge(owner)])
    await owner.goto(fixture.origin + '/profile')
    await owner.getByRole('link', { name: 'FINN Tags' }).click()
    await expect(owner).toHaveURL(fixture.origin + manager)
    await owner.getByLabel('Private item label').fill(label)
    await owner.getByRole('button', { name: 'Create tag' }).click()
    await expect(owner.getByText('Tag created.')).toBeVisible()
    await expect(owner.getByText('Active', { exact: true })).toBeVisible()
    await owner.getByRole('button', { name: 'View QR' }).click()
    await expect(owner.getByText('Local preview. This QR works only on this computer.')).toBeVisible()
    await owner.getByRole('img', { name: /^FINN tag\./ }).evaluate((image) => image.decode())
    const download = owner.waitForEvent('download')
    await owner.getByRole('link', { name: 'Download PNG' }).click()
    const qr = await decodeQrImage(await readFile(await (await download).path()))
    expect(qr.jsQR).toBe(qr.zxing)
    expect(qr.zxing).toMatch(/\/tag\/[A-Za-z0-9_-]{24}$/)
    const scanUrl = qr.zxing
    await finder.goto(scanUrl)
    await expect(finder.getByRole('heading', { name: 'Found this?' })).toBeVisible()
    await expect(finder.getByText(label)).toHaveCount(0)
    await owner.goto(fixture.origin + '/notifications')
    await expect(owner.getByText(notification)).toHaveCount(0)
    await finder.getByRole('link', { name: 'Start a found report' }).click()
    await finder.locator('input[type=file][multiple]').setInputFiles({ name: 'fixture-object.png', mimeType: 'image/png', buffer: await samplePhoto() })
    await finder.getByLabel('Item name').fill('Fixture engineering calculator')
    await finder.getByRole('button', { name: 'Continue' }).click()
    await finder.getByLabel('Where did you find it?').fill('Fixture science hall')
    await finder.getByLabel('Currently kept at').fill('Fixture library desk')
    await finder.getByRole('checkbox', { name: /I agree to share these photos/ }).check()
    await finder.getByRole('button', { name: 'Report item' }).click()
    const signInLink = finder.getByRole('link', { name: 'Continue with Google' })
    const path = new URL((await signInLink.getAttribute('href')), fixture.origin).searchParams.get('next')
    expect(path).toBe('/found?tag=' + new URL(scanUrl).pathname.split('/').at(-1))
    await signInLink.click()
    // A disposable test session stands in for the provider callback. The browser uses FINN's ordinary draft transfer.
    await signIn(finderContext, fixture, tagAccounts.finder)
    await finder.goto(fixture.origin + path)
    await expect(finder.getByLabel('Currently kept at')).toHaveValue('Fixture library desk')
    await finder.getByRole('button', { name: 'Report item' }).click()
    await expect(finder.getByText('Item submitted. Under review.', { exact: true })).toBeVisible()
    await capture(finder, 'tagged-report-held')
    await owner.reload()
    await expect(owner.getByText(notification)).toHaveCount(0)

    await reviewer.goto(fixture.origin + '/review')
    await reviewer.getByRole('button', { name: 'Photo review · Fixture engineering calculator', exact: true }).click()
    await reviewer.getByRole('img', { name: /^Submitted photo/ }).evaluate((image) => image.decode())
    await reviewer.getByLabel('Decision').selectOption('approve')
    await reviewer.getByLabel('Reason', { exact: true }).fill('The isolated item photo and public fields were reviewed.')
    await reviewer.getByRole('checkbox', { name: /I inspected every photo/ }).check()
    await reviewer.getByRole('button', { name: 'Save decision' }).click()
    await expect(reviewer.getByText('Report published.', { exact: true })).toBeVisible()
    await owner.reload()
    const privateNotice = owner.getByRole('link', { name: notification })
    await expect(privateNotice).toHaveCount(1)
    await capture(owner, 'owner-private-notification')
    await guest.goto(fixture.origin + '/notifications')
    await expect(guest.getByText(notification)).toHaveCount(0)
    await privateNotice.click()
    await owner.getByLabel('Describe your item').fill('Fixture evidence supplied for the finder to check')
    await owner.getByRole('button', { name: 'Submit claim' }).click()
    await expect(owner.getByText('Pending verification', { exact: true })).toBeVisible()
    const publicPath = new URL(owner.url()).pathname
    await finder.goto(fixture.origin + publicPath)
    await finder.getByRole('button', { name: 'Approve for handover' }).tap()
    await finder.getByRole('button', { name: 'Get handover code' }).tap()
    const handoverCode = (await finder.locator('.handover-code strong').textContent()).trim()
    await finder.getByRole('button', { name: 'I handed the item back' }).tap()
    await expect(finder.getByText('Your confirmation was recorded.')).toBeVisible()
    await owner.getByRole('button', { name: 'Refresh status' }).click()
    await owner.getByLabel('Handover code').fill(handoverCode)
    await owner.getByRole('button', { name: 'Confirm receipt with code' }).click()
    await expect(owner.getByText('Recovered', { exact: true })).toBeVisible()
    await guest.goto(fixture.origin + publicPath)
    await expect(guest.getByText('Recovered', { exact: true })).toBeVisible()
    await capture(guest, 'verified-mutual-return')

    await owner.goto(fixture.origin + manager)
    await owner.getByRole('button', { name: 'Revoke', exact: true }).click()
    await owner.getByRole('button', { name: 'Confirm revocation' }).click()
    await expect(owner.getByText('Revoked', { exact: true })).toBeVisible()
    await owner.reload()
    await expect(owner.getByText('Revoked', { exact: true })).toBeVisible()
    await guest.goto(scanUrl)
    await expect(guest.getByText('This FINN Tag is unavailable.')).toBeVisible()
    await expect(guest.getByRole('link', { name: 'Start a standalone report' })).toBeVisible()
  } finally { await Promise.all(contexts.map((context) => context.close())); await fixture.close() }
})

test('tag controls are monochrome, stable, keyboard accessible and safe in the PWA cache', async ({ browser }) => {
  test.setTimeout(65_000)
  const fixture = await startTagFixture()
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const touchContext = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const session = await fixture.session(tagAccounts.owner)
    await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true }])
    await createTag(fixture, session, label)
    const page = await context.newPage()
    await page.goto(fixture.origin + manager)
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    await page.reload()
    await page.waitForFunction(() => !!navigator.serviceWorker.controller)
    const view = page.getByRole('button', { name: 'View QR' })
    await view.scrollIntoViewIfNeeded()
    const position = await view.boundingBox()
    await page.mouse.move(position.x + 8, position.y + 12)
    await expect(view).toHaveAttribute('data-finn-motion', 'surface')
    await expect(view).not.toHaveAttribute('data-liquid')
    await expect.poll(() => view.evaluate((element) => Math.abs(new DOMMatrixReadOnly(getComputedStyle(element).transform).e))).toBeGreaterThan(3)
    expect(await view.evaluate((element, point) => document.elementFromPoint(point.x + 2, point.y + point.height / 2) === element, position)).toBe(true)
    await page.mouse.move(2, 2)
    await page.keyboard.press('Tab')
    await view.focus()
    await expect(view).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Enter')
    await page.getByRole('img', { name: /^FINN tag\./ }).evaluate((image) => image.decode())
    const inventory = await page.evaluate(async () => {
      const cachesByName = await Promise.all((await caches.keys()).map((name) => caches.open(name)))
      return (await Promise.all(cachesByName.map((cache) => cache.keys()))).flat().map((entry) => new URL(entry.url).pathname)
    })
    expect(inventory.length).toBeGreaterThan(0)
    expect(inventory.every((path) => /^\/assets\/.+\.(js|css)$/.test(path))).toBe(true)
    for (const width of [320, 375, 390, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.getByRole('button', { name: 'Hide QR' }).hover()
    await expect(page.getByRole('button', { name: 'Hide QR' })).toHaveCSS('transform', 'none')

    await signIn(touchContext, fixture, tagAccounts.owner)
    const touch = await touchContext.newPage()
    await touch.goto(fixture.origin + manager)
    const tap = touch.getByRole('button', { name: 'View QR' })
    const box = await tap.boundingBox()
    const cdp = await touchContext.newCDPSession(touch)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 18, y: box.y + box.height / 2 }] })
    await expect(tap).toHaveAttribute('data-pressed', 'true')
    await expect(tap).not.toHaveAttribute('data-liquid')
    await expect.poll(() => tap.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).a)).toBeLessThan(.96)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect(tap).not.toHaveAttribute('data-pressed')
    await expect.poll(() => tap.evaluate((element) => new DOMMatrixReadOnly(getComputedStyle(element).transform).a)).toBe(1)
    await expect(touch.getByRole('img', { name: /^FINN tag\./ })).toHaveCount(0)
  } finally { await Promise.all([context.close(), touchContext.close()]); await fixture.close() }
})

test('switch between Signature and Compact without changing the tag URL', async ({ browser }) => {
  test.setTimeout(60_000)
  const fixture = await startTagFixture()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, acceptDownloads: true })
  try {
    const session = await fixture.session(tagAccounts.owner)
    await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true }])
    const tag = await createTag(fixture, session, label)
    const code = await fixture.store.tagCode(tagAccounts.owner, tag.id)
    const target = fixture.origin + '/tag/' + code
    const page = await context.newPage()
    await page.goto(fixture.origin + manager)
    await page.getByRole('button', { name: 'View QR' }).tap()
    await expect(page.getByRole('radio', { name: 'Signature Edition' })).toBeChecked()
    await page.getByRole('radio', { name: 'Electric Blue' }).check()
    const signature = page.getByRole('img', { name: /Signature Edition/ })
    await signature.evaluate((image) => image.decode())
    await expect(signature).toHaveAttribute('src', /edition=blue&style=auto$/)
    const compact = page.getByRole('radio', { name: 'Compact Edition' })
    await page.keyboard.press('Tab')
    await compact.focus()
    await expect(compact.locator('..')).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Space')
    await expect(compact).toBeChecked()
    await expect(compact.locator('..')).not.toHaveAttribute('data-liquid')
    await expect(page.getByRole('radio', { name: 'Electric Blue' })).toHaveCount(0)
    await expect(page.getByRole('img', { name: /Compact Edition/ })).toHaveAttribute('width', '1152')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    const download = page.waitForEvent('download')
    await page.getByRole('link', { name: 'Download PNG' }).tap()
    const image = await download
    expect(image.suggestedFilename()).toBe('FINN-tag-compact.png')
    expect(await decodeQrImage(await readFile(await image.path()))).toEqual({ jsQR: target, zxing: target })
    await page.getByRole('radio', { name: 'Signature Edition' }).check()
    await expect(page.getByRole('radio', { name: 'Electric Blue' })).toBeChecked()
    await expect(page.getByRole('link', { name: 'Download SVG' })).toHaveAttribute('href', /edition=blue&style=auto/)
  } finally { await context.close(); await fixture.close() }
})
