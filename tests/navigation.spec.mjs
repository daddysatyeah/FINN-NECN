import { test, expect } from '@playwright/test'
import { startReportingFixture } from './reporting-fixture.mjs'
import { mkdir } from 'node:fs/promises'

let fixture
test.beforeAll(async () => { fixture = await startReportingFixture({ activity: true }) })
test.afterAll(async () => { await fixture?.close() })

test('already loaded account route code does not replace the page with a global loading screen', async ({ page }) => {
  await page.goto(fixture.origin + '/profile')
  await page.getByRole('button', { name: 'Continue with Google' }).waitFor()
  await page.evaluate(() => {
    window.finnSawGlobalLoading = false
    const main = document.querySelector('main')
    new MutationObserver(() => {
      if (main.textContent.trim() === 'Loading…' || main.querySelector('[data-route-loading]')) window.finnSawGlobalLoading = true
    }).observe(main, { subtree: true, childList: true, characterData: true })
  })
  await page.locator('nav[aria-label="Account links"] a[href="/settings"]').click()
  await expect(page.locator('main h1')).toHaveText('Settings')
  expect(await page.evaluate(() => window.finnSawGlobalLoading)).toBe(false)
})

test('navigation intent loads only static assets and still waits for fresh authentication', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }))
  const identity = page.waitForResponse('**/api/me/profile/avatar')
  await page.goto(fixture.origin)
  await identity
  const api = []
  page.on('request', request => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(new URL(request.url()).pathname) })
  const chunk = page.waitForResponse(response => /\/assets\/report-flow-[^/]+\.js$/.test(new URL(response.url()).pathname))
  await page.getByRole('main').getByRole('link', { name: 'Lost', exact: true }).focus()
  expect((await chunk).status()).toBe(200)
  expect(api).toEqual([])
  let release
  const blocked = new Promise(resolve => { release = resolve })
  await page.route('**/api/session', async route => { await blocked; await route.continue() })
  await page.getByRole('main').getByRole('link', { name: 'Lost', exact: true }).click()
  await expect(page).toHaveURL(/\/lost$/)
  await expect(page.getByRole('heading', { name: 'Lost', exact: true })).toBeVisible()
  await expect(page.locator('input[name="name"]')).toHaveCount(0)
  release()
  await expect(page.locator('input[name="name"]')).toBeVisible()
  expect(api.filter(path => path === '/api/session')).toHaveLength(1)
})

test('a genuinely pending route has an immediate heading without pretending its form loaded', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }))
  let release
  const blocked = new Promise(resolve => { release = resolve })
  await page.route('**/assets/report-flow-*.js', async route => { await blocked; await route.continue() })
  await page.goto(fixture.origin)
  await page.getByRole('main').getByRole('link', { name: 'Found', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Found', exact: true })).toBeVisible()
  await expect(page.locator('[data-route-loading]')).toBeVisible()
  await expect(page.locator('input[name="name"]')).toHaveCount(0)
  release()
  await expect(page.locator('input[name="name"]')).toBeVisible()
})

test('mobile touch opens the route immediately while code is pending', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const page = await context.newPage()
    await page.addInitScript(() => {
      localStorage.setItem('finn:opening-seen', '1')
      Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } })
    })
    let release
    const blocked = new Promise(resolve => { release = resolve })
    await page.route('**/assets/report-flow-*.js', async route => { await blocked; await route.continue() })
    await page.goto(fixture.origin)
    await page.getByRole('main').getByRole('link', { name: 'Lost', exact: true }).tap()
    await expect(page).toHaveURL(/\/lost$/)
    await expect(page.locator('[data-route-loading] h1')).toHaveText('Lost')
    await expect(page.locator('input[name="name"]')).toHaveCount(0)
    release()
    await expect(page.locator('input[name="name"]')).toBeVisible()
  } finally { await context.close() }
})

test('failed route code produces the existing unavailable state and a working home link', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }))
  await page.route('**/assets/report-flow-*.js', route => route.abort('failed'))
  await page.goto(fixture.origin)
  await page.getByRole('main').getByRole('link', { name: 'Found', exact: true }).click()
  await expect(page.getByText('Found reports aren’t available yet.')).toBeVisible()
  await expect(page.locator('input[name="name"]')).toHaveCount(0)
  await page.getByRole('link', { name: 'Back to home' }).click()
  await expect(page.locator('main .capsule')).toHaveCount(2)
})

test('wordmark returns home immediately with a 700ms curtain and respects reduced motion', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
  await page.goto(fixture.origin + '/profile')
  await page.getByRole('link', { name: 'FINN home', exact: true }).click()
  await expect(page).toHaveURL(fixture.origin + '/')
  const curtain = page.locator('.brand-reveal')
  await expect(curtain).toHaveCSS('animation-duration', '0.7s')
  await expect(curtain).toHaveCSS('pointer-events', 'none')
  await expect(page.getByRole('main').getByRole('link', { name: 'Lost', exact: true })).toBeVisible()
  await expect(curtain).toHaveCount(0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('link', { name: 'FINN home', exact: true }).click()
  await expect(curtain).toHaveCount(0)
})

test('returning focus to the gallery revalidates the actual list without background polling', async ({ page }) => {
  await page.goto(fixture.origin + '/found-items')
  await expect(page.getByText('No items yet.', { exact: true })).toBeVisible()
  let requests = 0
  page.on('request', request => { if (new URL(request.url()).pathname === '/api/found/gallery') requests++ })
  const refreshed = page.waitForResponse('**/api/found/gallery')
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect((await refreshed).status()).toBe(200)
  expect(requests).toBe(1)
  await expect(page.getByText('No items yet.', { exact: true })).toBeVisible()
})

for (const width of [390, 1440]) {
  test(`release homepage and support retain their layout at ${width}px`, async ({ page }) => {
    await mkdir('test-results/final-release', { recursive: true })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
    await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
    await page.goto(fixture.origin)
    await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
    await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.screenshot({ path: `test-results/final-release/home-${width}.png`, fullPage: true })
    await page.getByRole('link', { name: 'FINN support', exact: true }).click()
    await expect(page.getByRole('dialog').getByRole('textbox', { name: 'Ask FINN' })).toBeVisible()
    await page.screenshot({ path: `test-results/final-release/support-${width}.png`, fullPage: true })
    await page.keyboard.press('Escape')
    await expect(page.getByRole('link', { name: 'FINN support', exact: true })).toBeFocused()
  })
}
