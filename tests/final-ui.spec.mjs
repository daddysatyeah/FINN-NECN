import { mkdir } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { startReportingFixture } from './reporting-fixture.mjs'

let fixture
test.beforeAll(async () => { fixture = await startReportingFixture() })
test.afterAll(async () => { await fixture?.close() })

test('sample gallery stays isolated, searches and sorts at desktop and mobile widths', async ({ page }) => {
  const requests = []
  page.on('request', request => requests.push({ path: new URL(request.url()).pathname, method: request.method() }))
  await mkdir('test-results/final-ui', { recursive: true })
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto(fixture.origin + '/found-items?demo=1')
    await expect(page.locator('.demo-grid > li')).toHaveCount(10)
    await expect.poll(() => page.locator('.demo-grid img').evaluateAll(images => images.every(image => image.complete && image.naturalWidth > 0))).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    expect(await page.locator('.demo-grid').evaluate(n => getComputedStyle(n).gridTemplateColumns.split(' ').length)).toBe(width > 767 ? 4 : 2)
    await page.screenshot({ path: `test-results/final-ui/samples-${width}.png`, fullPage: true })
    await page.getByLabel('Sort', { exact: true }).selectOption('oldest')
    await expect(page.locator('.demo-grid > li > strong').first()).toHaveText('Fold-up umbrella')
    await page.getByRole('searchbox').fill('ECE')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.locator('.demo-grid > li')).toHaveCount(2)
    await page.getByRole('searchbox').fill('does-not-exist')
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.getByRole('status').filter({ hasText: 'No sample items' })).toBeVisible()
  }
  expect(requests.filter(r => r.method !== 'GET')).toEqual([])
  expect(requests.filter(r => /^\/api\/(found|public\/reports)/.test(r.path))).toEqual([])
})
