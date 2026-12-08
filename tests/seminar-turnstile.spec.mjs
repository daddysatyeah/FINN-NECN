import { expect, test } from '@playwright/test'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

const widget = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'

test('a managed-hostname error blocks reporting without offering a useless retry', async ({ browser }) => {
  const fixture = await startReportingFixture()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    const value = await fixture.session(accounts.a)
    await context.addCookies([{ name: 'finn_session', value, url: fixture.origin, httpOnly: true }])
    await context.route(widget, route => route.fulfill({
      contentType: 'text/javascript',
      body: "window.turnstile = { render(_, options) { options['error-callback']('110200'); return 'fixture' }, remove() {} }",
    }))
    const page = await context.newPage()
    await page.goto(fixture.origin + '/lost')
    await page.getByLabel('Item name').fill('Red notebook')
    await page.getByRole('button', { name: 'Continue', exact: true }).click()
    await page.getByLabel('Where did you last see it?').fill('Reading room')
    await expect(page.getByText('Verification is unavailable on this site.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Retry verification' })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Register complaint' })).toBeDisabled()
    await expect(page.getByLabel('Where did you last see it?')).toHaveValue('Reading room')
  } finally {
    await context.close()
    await fixture.close()
  }
})

test('claim evidence is retained and a new verification token is required on retry', async ({ browser }) => {
  const fixture = await startReportingFixture({ recovery: true })
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } })
  try {
    const [finder, value] = await Promise.all([accounts.a, accounts.b].map(id => fixture.session(id)))
    const found = await fixture.submit(finder, reportInput('found', {
      name: 'Notebook', location: 'Library', custody: 'Library desk',
    }), [await samplePhoto()])
    const slug = await fixture.allowFixturePublication(found.key, { photo: true })
    await context.addCookies([{ name: 'finn_session', value, url: fixture.origin, httpOnly: true }])
    await context.route(widget, route => route.fulfill({
      contentType: 'text/javascript',
      body: `let mounts = 0;
        window.turnstile = {
          render(_, options) {
            if (options.action !== 'claim' || options.appearance !== 'interaction-only') throw new Error('Unexpected widget settings');
            mounts += 1;
            if (mounts === 1) options['timeout-callback']();
            else options.callback('report-fixture-' + crypto.randomUUID());
            return 'fixture-' + mounts;
          },
          remove() {}
        }`,
    }))
    const page = await context.newPage()
    await page.goto(fixture.origin + '/reports/' + slug)
    await page.getByRole('link', { name: 'This is mine' }).click()
    const detail = page.getByLabel('Describe your item')
    await detail.fill('A scratch on the inside cover')
    const submit = page.getByRole('button', { name: 'Submit claim' })
    await expect(submit).toBeDisabled()
    await page.getByRole('button', { name: 'Retry verification' }).click()
    await expect(detail).toHaveValue('A scratch on the inside cover')
    await expect(submit).toBeEnabled()
    const request = page.waitForResponse(response => response.url().endsWith('/claims') && response.request().method() === 'POST')
    await submit.click()
    expect((await request).status()).toBe(201)
    await expect(page.getByText('Pending verification', { exact: true })).toBeVisible()
  } finally {
    await context.close()
    await fixture.close()
  }
})
