import { expect, test } from '@playwright/test'
import { accounts, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'
import { previewTurnstileToken } from './preview-turnstile.mjs'

// This test uses Cloudflare's real test widget and Siteverify. Only failures are injected.
test('Lost and Found save with the documented preview challenge and keep drafts through retry', async ({ browser }) => {
  test.skip(process.env.FINN_VERIFY_PREVIEW_TURNSTILE !== '1', 'Opt in to the live Cloudflare test widget and Siteverify')
  test.setTimeout(150_000)
  const fixture = await startReportingFixture({ localReview: true, previewTurnstile: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' })
  try {
    await expect(fixture.submit(null, { kind: 'lost', name: 'Guest report' })).rejects.toThrow('401')
    const session = await fixture.session(accounts.a)
    await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
    const page = await context.newPage()
    const submit = () => page.waitForResponse((response) => response.url() === fixture.origin + '/api/reports'
      && response.request().method() === 'POST', { timeout: 30000 })
    const ready = (name) => expect(page.getByRole('button', { name, exact: true })).toBeEnabled({ timeout: 35000 })
    const widgetScript = /^https:\/\/challenges\.cloudflare\.com\/turnstile\/v0\/api\.js/
    await page.route(widgetScript, (route) => route.abort(), { times: 1 })

    await page.goto(fixture.origin + '/lost')
    await page.getByLabel('Item name').fill('Navy blue notebook')
    await page.getByLabel('Describe your item').fill('Ruled pages and an elastic closure')
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    const lastSeen = page.getByLabel('Where did you last see it?')
    await lastSeen.fill('Library reading room')
    await expect(page.getByText('Verification needs to be restarted.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Register complaint' })).toBeDisabled()
    await page.getByRole('button', { name: 'Retry verification' }).click()
    await ready('Register complaint')
    await expect(lastSeen).toHaveValue('Library reading room')

    await page.route('**/api/reports', (route) => route.continue({
      headers: { ...route.request().headers(), 'X-Finn-Turnstile': 'invalid-test-token' },
    }), { times: 1 })
    const failedRequest = submit()
    await page.getByRole('button', { name: 'Register complaint' }).click()
    const failed = await failedRequest
    expect(failed.status()).toBe(400)
    expect((await failed.json()).error).toBe('challenge_invalid')
    await expect(lastSeen).toHaveValue('Library reading room')
    await expect(lastSeen).toBeEditable()
    await page.reload()
    await expect(lastSeen).toHaveValue('Library reading room')
    await ready('Register complaint')
    const lostRequest = submit()
    await page.getByRole('button', { name: 'Register complaint' }).click()
    const lost = await lostRequest
    expect(lost.status()).toBe(201)
    expect(await lost.request().headerValue('X-Finn-Turnstile')).toBe(previewTurnstileToken)
    await expect(page.getByRole('heading', { name: 'Complaint registered.' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Share this in your groups.' })).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(fixture.origin + '/found')
    await page.getByLabel('Item name').fill('Graphing calculator')
    await page.getByLabel('Item details').fill('Black calculator with a protective cover')
    await page.locator('input[type=file]').last().setInputFiles({
      name: 'test-calculator.png', mimeType: 'image/png', buffer: await samplePhoto(),
    })
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByLabel('Where did you find it?').fill('West hall')
    await page.getByLabel('Currently kept at').fill('Library desk')
    await page.getByLabel(/I agree to share these photos/).check()
    await ready('Report item')
    const foundRequest = submit()
    await page.getByRole('button', { name: 'Report item', exact: true }).click()
    const found = await foundRequest
    expect(found.status()).toBe(201)
    expect(await found.request().headerValue('X-Finn-Turnstile')).toBe(previewTurnstileToken)
    await expect(page.getByRole('heading', { name: 'Thank you.' })).toBeVisible()
    await expect(page.getByText('Item submitted. Under review.')).toBeVisible()
    const ids = await fixture.db.query("select name, description, publication_state from finn.reports where name in ('Navy blue notebook', 'Graphing calculator') order by name")
    expect(ids.rows).toEqual([
      { name: 'Graphing calculator', description: 'Black calculator with a protective cover', publication_state: 'held' },
      { name: 'Navy blue notebook', description: 'Ruled pages and an elastic closure', publication_state: 'published' },
    ])
  } finally {
    await context.close()
    await fixture.close()
  }
})
