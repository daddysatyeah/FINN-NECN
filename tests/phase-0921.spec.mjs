import { mkdir, readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import jsQR from 'jsqr'
import sharp from 'sharp'
import { accounts, localReviewer, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

const itemName = 'Black device with pale cables'
const proof = 'Small mark on the left edge'
test.use({ actionTimeout: 10_000 })

async function photos() {
  try {
    const files = await Promise.all([0, 35].map(async (angle) => ({
      name: `device-${angle}.jpg`, mimeType: 'image/jpeg',
      buffer: await readFile(new URL(`../.cache/finn-phase-041/242_r${angle}.jpg`, import.meta.url)),
    })))
    console.log('Review workflow photos: two cached public ALOI photographs of object 242.')
    return files
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    console.log('Review workflow photos: synthetic object illustrations in this checkout.')
    const buffer = await samplePhoto()
    return [{ name: 'test-device.png', mimeType: 'image/png', buffer },
      { name: 'test-side.png', mimeType: 'image/png', buffer: await sharp(buffer).flop().png().toBuffer() }]
  }
}

async function openMember(context, fixture, id) {
  const value = await fixture.session(id)
  await context.addCookies([{ name: 'finn_session', value, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
  await context.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `window.turnstile = {
      render(_node, options) { options.callback('report-fixture-' + crypto.randomUUID()); return 'fixture' },
      remove() {}
    }`,
  }))
  return context.newPage()
}

async function submitReport(page, origin, kind, files) {
  const found = kind === 'found'
  await page.goto(origin + '/' + kind)
  await page.locator('input[type=file]').last().setInputFiles(files)
  if (found) await page.getByLabel('Item name').fill(itemName)
  await page.getByRole('button', { name: 'Continue' }).click()
  await page.getByLabel(found ? 'Where did you find it?' : 'Where did you last see it?').fill('Science hall')
  if (found) {
    await page.getByLabel('Currently kept at').fill('Library desk')
    await page.getByLabel('Private identifying detail').fill('Finder note kept private')
  }
  await page.getByRole('checkbox', { name: /I agree to share these photos/ }).check()
  await page.getByRole('button', { name: found ? 'Report item' : 'Register complaint' }).click()
  await expect(page.getByText(found ? 'Item submitted. Under review.' : 'Complaint submitted. Under review.', { exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Open public complaint' })).toHaveCount(0)
  await expect(page.getByRole('link', { name: 'Download poster' })).toHaveCount(0)
}

async function approve(page, title, photoCount) {
  await page.getByRole('button', { name: title, exact: true }).click()
  await expect(page.getByRole('img', { name: /Submitted photo/ })).toHaveCount(photoCount)
  for (const photo of await page.getByRole('img', { name: /Submitted photo/ }).all()) {
    await expect.poll(() => photo.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0)
  }
  await page.getByRole('combobox', { name: 'Decision' }).selectOption('approve')
  await page.getByLabel('Reason', { exact: true }).fill('Each photo shows the item only, with no private details.')
  await expect(page.getByRole('button', { name: 'Save decision' })).toBeDisabled()
  await page.getByRole('checkbox', { name: /I inspected every photo/ }).check()
  await page.getByRole('button', { name: 'Save decision' }).click()
  await expect(page.getByText('Report published.', { exact: true })).toBeVisible()
}

async function scanPoster(page, url, size) {
  const downloaded = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download poster' }).click()
  const png = await readFile(await (await downloaded).path())
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  expect([info.width, info.height]).toEqual(size)
  expect(jsQR(new Uint8ClampedArray(data), info.width, info.height)?.data).toBe(url)
}

test('authorize both photo reports, scan the poster and recover the item through each participant’s browser', async ({ browser }) => {
  test.setTimeout(95_000)
  const fixture = await startReportingFixture({ localReview: true })
  const mobile = { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' }
  const [studentContext, finderContext, reviewerContext, guestContext] = await Promise.all([
    browser.newContext(mobile),
    browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' }),
    browser.newContext(mobile), browser.newContext(mobile),
  ])
  try {
    const objects = await photos()
    const [student, finder, reviewer, guest] = await Promise.all([
      openMember(studentContext, fixture, accounts.a), openMember(finderContext, fixture, accounts.b),
      openMember(reviewerContext, fixture, localReviewer), guestContext.newPage(),
    ])
    await submitReport(student, fixture.origin, 'lost', [objects[0]])
    await submitReport(finder, fixture.origin, 'found', objects)
    await guest.goto(fixture.origin + '/found-items')
    await expect(guest.getByRole('link', { name: itemName })).toHaveCount(0)
    const noticesPath = fixture.origin + '/api/notifications?filter=lost'
    expect((await (await guest.request.get(noticesPath)).json()).items).toEqual([])
    expect((await guest.request.get(fixture.origin + '/review')).status()).toBe(404)

    await reviewer.goto(fixture.origin + '/review')
    await expect(reviewer.getByRole('heading', { name: 'Private review' })).toBeVisible()
    await expect(reviewer.getByRole('button', { name: /Photo review ·/ })).toHaveCount(2)
    for (const width of [320, 390, 768, 1440]) {
      await reviewer.setViewportSize({ width, height: 850 })
      expect(await reviewer.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await reviewer.setViewportSize({ width: 390, height: 844 })
    await approve(reviewer, 'Photo review · Photo-only complaint', 1)
    await approve(reviewer, `Photo review · ${itemName}`, 2)
    await expect(reviewer.getByText('No cases to review.')).toBeVisible()

    await student.getByRole('button', { name: 'Refresh review status' }).click()
    await expect(student.getByRole('heading', { name: 'Complaint registered.' })).toBeVisible()
    await expect(student.getByRole('heading', { name: 'Share this in your groups.' })).toBeVisible()
    const lostUrl = await student.getByRole('link', { name: 'Open public complaint' }).getAttribute('href')
    const lostSlug = new URL(lostUrl).pathname.split('/').at(-1)
    const lostAlerts = (await (await guest.request.get(noticesPath)).json()).items
    expect(lostAlerts.map((item) => item.slug)).toEqual([lostSlug])
    await scanPoster(student, lostUrl, [1080, 1920])
    await student.getByRole('radio', { name: 'Post 4:5' }).check()
    await scanPoster(student, lostUrl, [1080, 1350])
    await finder.getByRole('button', { name: 'Refresh review status' }).click()
    await expect(finder.getByText('Item reported', { exact: true })).toBeVisible()

    await guest.reload()
    const foundItem = guest.locator('.found-grid').getByRole('link').filter({ hasText: itemName })
    await expect(foundItem).toHaveCount(1)
    await expect(foundItem.locator('img')).toBeVisible()
    const foundUrl = new URL(await foundItem.getAttribute('href'), fixture.origin)
    const foundSlug = foundUrl.pathname.split('/').at(-1)
    const journey = await (await guest.request.get(`${fixture.origin}/api/public/reports/${foundSlug}/journey`)).json()
    expect(journey.photos).toEqual([0, 1])
    await student.goto(foundUrl.href)
    await student.getByRole('link', { name: 'This is mine' }).click()
    await student.getByLabel('Describe your item').fill(proof)
    await student.getByLabel('Proof of ownership').setInputFiles(objects[1])
    await student.getByLabel('Link your lost complaint').selectOption(lostSlug)
    await student.getByRole('button', { name: 'Submit claim' }).click()
    await expect(student.getByText('Pending verification', { exact: true })).toBeVisible()

    await finder.goto(foundUrl.href)
    await finder.getByText('Ownership evidence', { exact: true }).click()
    await expect(finder.getByText(proof, { exact: true })).toBeVisible()
    const evidence = await finder.getByRole('link', { name: 'Open private evidence photo' }).getAttribute('href')
    expect((await guest.request.get(fixture.origin + evidence)).status()).toBe(401)
    await finder.getByRole('button', { name: 'Approve for handover' }).click()
    await finder.getByRole('button', { name: 'I handed the item back' }).click()
    await expect(finder.getByText('Your confirmation was recorded.')).toBeVisible()
    await expect(finder.getByText('Recovered', { exact: true })).toHaveCount(0)
    await student.getByRole('button', { name: 'Refresh status' }).click()
    await student.getByRole('button', { name: 'I received the item' }).click()
    await expect(student.getByText('Recovered', { exact: true })).toBeVisible()
    await guest.goto(lostUrl)
    await expect(guest.getByText('Recovered', { exact: true })).toBeVisible()
    await expect(guest.getByText(proof)).toHaveCount(0)
    await expect(guest.getByText('Finder note kept private')).toHaveCount(0)

    const { rows: [events] } = await fixture.db.query(`select
      (select count(*) from finn.local_review_events where decision='approve') as approvals,
      (select count(*) from finn.report_outbox) as lost_outbox,
      (select count(*) from finn.notice_events where kind='lost') as lost_notice,
      (select count(*) from finn.notice_events where kind='recovered') as recovery_notice,
      (select count(*) from finn.recoveries) as recoveries,
      (select count(*) from finn.recognitions) as recognition`)
    expect(events).toEqual({ approvals: 2, lost_outbox: 1, lost_notice: 1, recovery_notice: 1, recoveries: 1, recognition: 1 })
    await mkdir('test-results/phase-0921', { recursive: true })
    await guest.screenshot({ path: 'test-results/phase-0921/recovered-public-mobile.png' })
  } finally {
    await Promise.all([studentContext.close(), finderContext.close(), reviewerContext.close(), guestContext.close()])
    await fixture.close()
  }
})
