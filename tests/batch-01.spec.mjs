import { expect, test } from '@playwright/test'
import { mkdir } from 'node:fs/promises'
import { startReportingFixture } from './reporting-fixture.mjs'

let fixture
test.beforeAll(async () => {
  fixture = await startReportingFixture({ activity: true, recovery: true })
  await mkdir('test-results/batch-01', { recursive: true })
})
test.afterAll(async () => { await fixture?.close() })

for (const width of [390, 1440]) {
  test(`signed-out routes settle without exceptions or overflow at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000)
    const exceptions = []
    page.on('pageerror', error => exceptions.push(error.message))
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const path of ['/', '/lost', '/found', '/found-items', '/campus-heroes', '/profile', '/my-reports',
      '/notifications', '/settings', '/install-and-share', '/finn-tags', '/avatar', '/hero-card',
      '/help', '/moderation', '/review', '/reports/missing-fixture', '/tag/invalid', '/missing-route']) {
      const response = await page.goto(fixture.origin + path)
      if (path === '/review') {
        expect([403, 404]).toContain(response.status())
        continue
      }
      await expect(page.locator('main h1')).toBeVisible()
      await expect(page.locator('main')).not.toContainText(/^Loading/)
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await expect(page.getByRole('link', { name: 'FINN home', exact: true })).toBeVisible()
    }
    await page.goto(fixture.origin + '/profile')
    await expect(page.getByRole('button', { name: 'Continue with Google' })).toBeVisible()
    await page.screenshot({ path: `test-results/batch-01/guest-profile-${width}.png`, fullPage: true })
    expect(exceptions).toEqual([])
  })
}

test('gallery network failure offers retry and recovers without invented items', async ({ page }) => {
  await page.route('**/api/found/gallery', route => route.abort('failed'))
  await page.goto(fixture.origin + '/found-items')
  await page.getByRole('button', { name: 'Try again', exact: true }).waitFor()
  await page.unroute('**/api/found/gallery')
  await page.getByRole('button', { name: 'Try again', exact: true }).click()
  await expect(page.getByText('No items yet.', { exact: true })).toBeVisible()
})
