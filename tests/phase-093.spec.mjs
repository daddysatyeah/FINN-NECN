import { randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { accounts, localReviewer, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'
import { privateAvatarPages } from '../server/private-avatar-art.ts'

test.use({ actionTimeout: 10_000 })
const question = 'What is marked inside the battery cover?'
const answer = 'A small violet triangle'

async function signIn(context, fixture, session) {
  await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
}

async function challenge(context) {
  await context.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `window.turnstile = {
      render(_node, options) { options.callback('report-fixture-' + crypto.randomUUID()); return 'fixture' },
      remove() {}
    }`,
  }))
}

test('linked guest draft, privacy preview, private answer, coded return and Impact work together', async ({ browser }) => {
  test.setTimeout(85_000)
  const checkAvatars = process.env.FINN_VERIFY_PRIVATE_AVATAR_ART === '1'
  const pageProvider = checkAvatars ? await privateAvatarPages(process.env.FINN_PRIVATE_AVATAR_ART_DIR
    ?? join(tmpdir(), 'finn-graduation-avatars')) : undefined
  const fixture = await startReportingFixture({ localReview: true, pageProvider })
  const mobile = { viewport: { width: 390, height: 844 }, hasTouch: true, reducedMotion: 'reduce' }
  const finderContext = await browser.newContext(mobile)
  const ownerContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  try {
    const [owner, finder, reviewer] = await Promise.all([
      fixture.session(accounts.a), fixture.session(accounts.b), fixture.session(localReviewer),
    ])
    if (checkAvatars) {
      const update = (session, selection, shareHero) => fetch(fixture.origin + '/api/me/profile/avatar', {
        method: 'PUT', headers: { Origin: fixture.origin, Cookie: `finn_session=${session}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ selection, shareHero, shareName: false }),
      })
      expect((await update(owner, 'graduate-female', false)).status).toBe(204)
      expect((await update(finder, 'graduate-male', true)).status).toBe(204)
      expect(await (await fetch(fixture.origin + '/api/heroes')).json()).toEqual([])
    }
    const lost = await fixture.submit(owner, reportInput('lost', { name: 'Black calculator' }))
    const lostUrl = fixture.origin + '/reports/' + lost.receipt.publicSlug
    const finderPage = await finderContext.newPage()
    const ownerPage = await ownerContext.newPage()
    await Promise.all([challenge(finderContext), challenge(ownerContext), signIn(ownerContext, fixture, owner)])
    await finderPage.goto(lostUrl)
    await finderPage.getByRole('link', { name: 'I found this' }).tap()
    await expect(finderPage).toHaveURL(fixture.origin + '/found?complaint=' + lost.receipt.publicSlug)
    const foundFormUrl = finderPage.url()
    expect(new URL(foundFormUrl).searchParams.get('complaint')).toBe(lost.receipt.publicSlug)
    const attach = finderPage.locator('input[type=file]').last()
    const photo = { name: 'calculator.png', mimeType: 'image/png', buffer: await samplePhoto() }
    const dark = await sharp({ create: { width: 100, height: 100, channels: 3, background: '#181818' } }).png().toBuffer()
    await attach.setInputFiles([photo, { ...photo, name: 'duplicate.png' }, { name: 'dark.png', mimeType: 'image/png', buffer: dark }])
    await expect(finderPage.getByText(/Same file as photo 1/)).toBeVisible()
    await expect(finderPage.getByText(/This photo looks dark.*Details look soft/)).toBeVisible()
    await finderPage.getByRole('button', { name: 'Remove photo 3' }).tap()
    await finderPage.getByRole('button', { name: 'Remove photo 2' }).tap()
    await finderPage.getByLabel('Item name').fill('Black calculator')
    await finderPage.getByRole('button', { name: 'Continue' }).tap()
    await finderPage.getByLabel('Where did you find it?').fill('West lecture hall')
    await finderPage.getByLabel('Currently kept at').fill('Library desk')
    await finderPage.getByLabel('Private identifying detail').fill(answer)
    await finderPage.getByLabel('Ownership question').fill(question)
    const preview = finderPage.getByRole('region', { name: 'Privacy preview' })
    await expect(preview).toContainText('Library desk')
    await expect(preview).toContainText('Photos without sharing permission.')
    await expect(preview).not.toContainText(answer)
    await finderPage.getByRole('checkbox', { name: /I agree to share/ }).check()
    await expect(preview).toContainText('1 photo after review.')
    for (const width of [320, 390, 768, 1440]) {
      await finderPage.setViewportSize({ width, height: 860 })
      expect(await finderPage.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await finderPage.setViewportSize({ width: 390, height: 844 })
    await finderPage.getByRole('button', { name: 'Report item' }).tap()
    await finderPage.getByRole('link', { name: 'Continue with Google' }).tap()
    await expect(finderPage).toHaveURL(/\/profile\?next=/)
    expect(new URL(finderPage.url()).searchParams.get('next')).toBe(new URL(foundFormUrl).pathname + new URL(foundFormUrl).search)
    await signIn(finderContext, fixture, finder)
    await finderPage.goto(foundFormUrl)
    await expect(finderPage.getByLabel('Ownership question')).toHaveValue(question)
    await finderPage.getByRole('checkbox', { name: /I agree to share/ }).check()
    const saved = finderPage.waitForResponse((reply) => reply.url() === fixture.origin + '/api/reports' && reply.status() === 201)
    await finderPage.getByRole('button', { name: 'Report item' }).tap()
    const requestKey = (await saved).request().headers()['idempotency-key']
    await expect(finderPage.getByRole('link', { name: 'Open linked complaint' })).toHaveAttribute('href', new URL(lostUrl).pathname)
    await expect(finderPage.getByText('Item submitted. Under review.')).toBeVisible()
    if (checkAvatars) await expect(finderPage.locator('.receipt-avatar-ready')).toHaveAttribute('src', '/avatar-art/graduate-male.png')

    const held = await (await finderPage.request.get(fixture.origin + '/api/me/moderation')).json()
    const reviewUrl = `${fixture.origin}/api/local-review/photo/${held.cases[0].id}`
    const review = await (await fetch(reviewUrl, { headers: { Cookie: `finn_session=${reviewer}` } })).json()
    expect(review.actions).toContain('approve')
    expect(review.photos).toHaveLength(1)
    const approval = await fetch(reviewUrl + '/decision', {
      method: 'POST', headers: { Origin: fixture.origin, Cookie: `finn_session=${reviewer}`,
        'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ decision: 'approve', reason: 'Synthetic item image, no private details.', reviewed: true, version: review.version }),
    })
    expect(approval.status).toBe(200)
    const found = await (await finderPage.request.get(fixture.origin + '/api/me/reports/submissions/' + requestKey)).json()
    const foundUrl = fixture.origin + '/reports/' + found.publicSlug
    await ownerPage.goto(foundUrl)
    await ownerPage.getByRole('link', { name: 'This is mine' }).click()
    await ownerPage.getByLabel('Describe your item').fill('Wear around the number keys')
    await ownerPage.getByLabel(question, { exact: false }).fill('A triangle under the cover')
    await expect(ownerPage.getByText(answer)).toHaveCount(0)
    await ownerPage.getByLabel('Link your lost complaint').selectOption(lost.receipt.publicSlug)
    await ownerPage.getByRole('button', { name: 'Submit claim' }).click()
    await expect(ownerPage.getByText('Pending verification', { exact: true })).toBeVisible()
    await finderPage.goto(foundUrl)
    await finderPage.getByText('Ownership evidence', { exact: true }).tap()
    await expect(finderPage.getByText(`Expected answer · ${answer}`)).toBeVisible()
    await expect(finderPage.getByText('Private response · A triangle under the cover')).toBeVisible()
    await finderPage.getByRole('button', { name: 'Approve for handover' }).tap()
    await finderPage.getByRole('button', { name: 'Get handover code' }).tap()
    const code = (await finderPage.locator('.handover-code strong').textContent()).trim()
    expect(code).toMatch(/^\d{8}$/)
    await finderPage.getByRole('button', { name: 'I handed the item back' }).tap()
    await expect(finderPage.getByText('Your confirmation was recorded.')).toBeVisible()
    if (checkAvatars) await expect(finderPage.locator('.receipt-avatar')).toHaveCount(0)
    await ownerPage.getByRole('button', { name: 'Refresh status' }).click()
    await ownerPage.getByLabel('Handover code').fill(code)
    await ownerPage.getByRole('button', { name: 'Confirm receipt with code' }).click()
    await expect(ownerPage.getByText('Recovered', { exact: true })).toBeVisible()
    if (checkAvatars) {
      await expect(ownerPage.locator('.receipt-avatar-ready')).toHaveAttribute('src', '/avatar-art/graduate-female.png')
      await finderPage.reload()
      await expect(finderPage.locator('.receipt-avatar-ready')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
    }
    await ownerPage.getByText('Recovery timeline', { exact: true }).click()
    await expect(ownerPage.getByText('Claimant confirmed receipt', { exact: true })).toBeVisible()
    await expect(ownerPage.getByText(/Time from Found report to return/)).toBeVisible()
    await ownerPage.goto(lostUrl)
    await expect(ownerPage.getByRole('link', { name: 'I found this' })).toHaveCount(0)
    await ownerPage.goto(fixture.origin + '/campus-heroes')
    if (checkAvatars) {
      await expect(ownerPage.locator('.hero-entry .campus-avatar img')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
      await expect(ownerPage.locator('.hero-entry')).toHaveText('Campus Hero')
    }
    await expect(ownerPage.getByRole('region', { name: 'FINN Impact' })).toContainText('Items recovered')
    await expect(ownerPage.getByRole('region', { name: 'FINN Impact' })).toContainText('Some totals are shown only when enough returns')
  } finally {
    await Promise.all([finderContext.close(), ownerContext.close()])
    await fixture.close()
  }
})
