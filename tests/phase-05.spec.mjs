import { mkdir } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

async function publish(fixture, owner, name) {
  const report = await fixture.submit(owner, reportInput('found', {
    name, description: 'Fixture item', location: 'Science block', custody: 'Library desk',
  }), [await samplePhoto()])
  return fixture.allowFixturePublication(report.key, { photo: true })
}

async function openMember(context, fixture, session) {
  await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
  await context.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `window.turnstile = {
      render(_node, options) { options.callback('report-fixture-' + crypto.randomUUID()); return 'fixture' },
      remove() {}
    }`,
  }))
}

test('gallery shows cleared photographs, two and four columns, sorted search and an honest photo-search state', async ({ page }) => {
  test.setTimeout(50_000)
  const fixture = await startReportingFixture({ recovery: true })
  try {
    const finder = await fixture.session(accounts.a)
    const older = await publish(fixture, finder, 'Blue calculator')
    await publish(fixture, finder, 'Calculator from the library')
    await publish(fixture, finder, 'Calculator from the lab')
    await publish(fixture, finder, 'Black calculator')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(fixture.origin + '/found-items')
    const grid = page.locator('.found-grid')
    await expect(grid.getByRole('link').first()).toContainText('Black calculator')
    await expect(grid.locator('img').first()).toHaveJSProperty('complete', true)
    expect(await grid.locator('img').first().evaluate((image) => image.naturalWidth)).toBeGreaterThan(0)
    await mkdir('test-results/phase-05', { recursive: true })
    for (const [width, columns] of [[320, 2], [375, 2], [390, 2], [768, 4], [1280, 4], [1440, 4]]) {
      await page.setViewportSize({ width, height: 860 })
      expect(await grid.evaluate((node) => getComputedStyle(node).gridTemplateColumns.split(' ').length)).toBe(columns)
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      if (width === 390 || width === 1440) await page.screenshot({ path: `test-results/phase-05/gallery-${width}.png` })
    }
    await page.getByLabel('Sort').selectOption('oldest')
    await expect(grid.getByRole('link').first()).toContainText('Blue calculator')
    const photoSearch = page.getByRole('button', { name: 'Search by photo' })
    const photoStatus = page.locator('#gallery-photo-search-status')
    await expect(photoSearch).toHaveAttribute('aria-expanded', 'false')
    await expect(photoSearch).toHaveAttribute('aria-controls', 'gallery-photo-search-status')
    await expect(photoStatus).toBeHidden()
    await photoSearch.focus()
    await page.keyboard.press('Enter')
    await expect(photoSearch).toHaveAttribute('aria-expanded', 'true')
    await expect(photoStatus).toHaveText('Photo search is unavailable. You can search by text.')
    await expect(photoStatus).toBeVisible()
    await page.keyboard.press('Space')
    await expect(photoSearch).toHaveAttribute('aria-expanded', 'false')
    await expect(photoStatus).toBeHidden()
    const search = page.getByRole('searchbox', { name: 'Search found items' })
    await search.fill('item with no matching text')
    await search.press('Enter')
    await expect(page.getByText('No items match your search.')).toBeVisible()
    await search.fill('blue calculator')
    await search.press('Enter')
    await expect(grid.getByRole('link')).toHaveCount(1)
    await grid.getByRole('link').click()
    await expect(page).toHaveURL(new RegExp('/reports/' + older + '$'))
    await expect(page.getByRole('heading', { name: 'Item journey' })).toBeVisible()
    await expect(page.getByText('Finder reported custody', { exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'This is mine' }).click()
    await expect(page.getByRole('link', { name: 'Sign in to continue' })).toHaveAttribute('href', /next=/)
  } finally {
    await fixture.close()
  }
})

test('student submits private evidence and a custody suggestion before mutual handover', async ({ browser }) => {
  test.setTimeout(65_000)
  const fixture = await startReportingFixture({ recovery: true })
  const studentContext = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' })
  const finderContext = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' })
  try {
    const [finder, student] = await Promise.all([fixture.session(accounts.a), fixture.session(accounts.b)])
    const slug = await publish(fixture, finder, 'Handover calculator')
    const linked = await fixture.submit(student, reportInput('lost', { name: 'My lost calculator' }))
    await openMember(studentContext, fixture, student)
    await openMember(finderContext, fixture, finder)
    const claimPage = await studentContext.newPage()
    const finderPage = await finderContext.newPage()
    const detail = fixture.origin + '/reports/' + slug

    await claimPage.goto(detail)
    await claimPage.getByRole('link', { name: 'Update item location' }).click()
    await claimPage.getByLabel('Where did you see it?').fill('Lab reception')
    await claimPage.getByRole('button', { name: 'Submit update' }).click()
    await expect(claimPage.getByText('Pending finder review')).toBeVisible()
    await expect(claimPage.locator('.custody-summary')).toContainText('Library desk')

    await finderPage.goto(detail)
    await finderPage.getByRole('button', { name: 'Confirm custody' }).click()
    await expect(finderPage.locator('.custody-summary')).toContainText('Lab reception')
    await expect(finderPage.getByText('Custody updated by finder')).toBeVisible()

    await claimPage.getByRole('link', { name: 'This is mine' }).click()
    await claimPage.getByLabel('Describe your item').fill('A scratch on the inside cover')
    await claimPage.getByLabel('Proof of ownership', { exact: false }).setInputFiles({
      name: 'fixture-evidence.png', mimeType: 'image/png', buffer: await samplePhoto(),
    })
    await claimPage.getByLabel('Link your lost complaint', { exact: false }).selectOption(linked.receipt.publicSlug)
    await claimPage.getByRole('button', { name: 'Submit claim' }).click()
    await expect(claimPage.getByText('Pending verification', { exact: true })).toBeVisible()

    await finderPage.getByRole('button', { name: 'Refresh status' }).click()
    await finderPage.getByText('Ownership evidence', { exact: true }).click()
    await expect(finderPage.getByText('A scratch on the inside cover')).toBeVisible()
    await finderPage.getByRole('button', { name: 'Approve for handover' }).click()
    await finderPage.getByRole('button', { name: 'I handed the item back' }).click()
    await expect(finderPage.getByText('Your confirmation was recorded.')).toBeVisible()
    await expect(finderPage.getByText('Recovered', { exact: true })).toHaveCount(0)

    await claimPage.getByRole('button', { name: 'Refresh status' }).click()
    await claimPage.getByRole('button', { name: 'I received the item' }).click()
    await expect(claimPage.getByText('Recovered', { exact: true })).toBeVisible()
    const guest = await browser.newPage()
    try {
      await guest.goto(fixture.origin + '/reports/' + linked.receipt.publicSlug)
      await expect(guest.getByText('Recovered', { exact: true })).toBeVisible()
      await expect(guest.getByText('A scratch on the inside cover')).toHaveCount(0)
    } finally { await guest.close() }
  } finally {
    await Promise.all([studentContext.close(), finderContext.close()])
    await fixture.close()
  }
})
