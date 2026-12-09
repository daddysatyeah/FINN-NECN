import { mkdir } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { startPrivateReviewer } from '../server/reviewer.ts'
import { localReviewer, startReportingFixture } from './reporting-fixture.mjs'
import { portableEnv } from './portable-fixture.mjs'

let fixture, runner
test.beforeAll(async () => {
  fixture = await startReportingFixture({ localReview: true })
  runner = await startPrivateReviewer(portableEnv, async () => ({ database: fixture.database, close: async () => {} }))
  await mkdir('test-results/portable-runner', { recursive: true })
})
test.afterAll(async () => { await runner?.stop(); await fixture?.close() })
for (const width of [390, 1440]) {
  test(`private reviewer UI renders with authorized fixture identity at ${width}px`, async ({ page }) => {
    const origin = 'http://127.0.0.1:4247'
    const exceptions = []
    page.on('pageerror', error => exceptions.push(error.message))
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await page.context().addCookies([{ name: 'finn_session', value: await fixture.session(localReviewer), url: origin, httpOnly: true, sameSite: 'Lax' }])
    await page.setViewportSize({ width, height: 900 })
    await page.goto(origin + '/review')
    await expect(page.getByText('No cases to review.', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await page.screenshot({ path: `test-results/portable-runner/reviewer-${width}.png`, fullPage: true })
    expect(exceptions).toEqual([])
  })
}
