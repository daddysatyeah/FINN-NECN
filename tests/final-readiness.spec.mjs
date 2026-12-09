import { mkdir, writeFile } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { startReportingFixture } from './reporting-fixture.mjs'

let fixture
test.beforeAll(async () => {
  fixture = await startReportingFixture({ activity: true, recovery: true })
  await mkdir('test-results/final-readiness', { recursive: true })
})
test.afterAll(async () => { await fixture?.close() })

for (const width of [320, 375, 768, 1280]) {
  test(`page connections and white canvas remain usable at ${width}px`, async ({ page }) => {
    test.setTimeout(90_000)
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const exceptions = []
    page.on('pageerror', error => exceptions.push(error.message))
    for (const path of ['/', '/lost', '/found', '/found-items', '/campus-heroes', '/profile', '/my-reports',
      '/notifications', '/settings', '/install-and-share', '/finn-tags', '/avatar', '/hero-card', '/help', '/moderation']) {
      await page.goto(fixture.origin + path)
      await expect(page.locator('main h1')).toBeVisible()
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
      await expect(page.locator('html')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
      for (const link of await page.locator('a:visible').all()) {
        expect(await link.getAttribute('href')).not.toBe('#')
      }
    }
    await page.screenshot({ path: `test-results/final-readiness/layout-${width}.png`, fullPage: true })
    expect(exceptions).toEqual([])
  })
}

test('bounded concurrent public reads preserve honest empty data and private access denial', async () => {
  const started = performance.now()
  const results = await Promise.all(Array.from({ length: 20 }, (_, n) => fetch(fixture.origin +
    ['/api/found/gallery', '/api/impact', '/api/heroes', '/api/me/tags'][n % 4])))
  expect(results.map(res => res.status)).toEqual(Array.from({ length: 20 }, (_, n) => n % 4 === 3 ? 401 : 200))
  const evidence = { requests: 20, elapsedMs: Math.round(performance.now() - started), statuses: results.map(r => r.status),
    scope: 'Disposable local PostgreSQL, not hosted load capacity' }
  await Promise.all(results.map(result => result.arrayBuffer()))
  await writeFile('test-results/final-readiness/concurrency.json', JSON.stringify(evidence, null, 2))
})

for (const firstVisit of [true, false]) {
  test(`measure cold mobile startup with curtain ${firstVisit ? 'enabled' : 'already seen'}`, async ({ browser }) => {
    test.setTimeout(60_000)
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    const page = await context.newPage()
    const session = await context.newCDPSession(page)
    await session.send('Network.enable')
    await session.send('Network.setCacheDisabled', { cacheDisabled: true })
    await session.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 200_000, uploadThroughput: 93_750 })
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    await page.addInitScript(({ firstVisit }) => {
      if (!firstVisit) localStorage.setItem('finn:opening-seen', '1')
      window.finnMeasured = { lcp: 0, cls: 0, blocking: 0, longTasks: 0, frames: [] }
      new PerformanceObserver(list => list.getEntries().forEach(entry => { window.finnMeasured.lcp = entry.startTime }))
        .observe({ type: 'largest-contentful-paint', buffered: true })
      new PerformanceObserver(list => list.getEntries().forEach(entry => { if (!entry.hadRecentInput) window.finnMeasured.cls += entry.value }))
        .observe({ type: 'layout-shift', buffered: true })
      new PerformanceObserver(list => list.getEntries().forEach(entry => {
        window.finnMeasured.blocking += Math.max(0, entry.duration - 50); window.finnMeasured.longTasks++
      })).observe({ type: 'longtask', buffered: true })
      let previous
      const frame = time => { if (previous) window.finnMeasured.frames.push(time - previous); previous = time; requestAnimationFrame(frame) }
      requestAnimationFrame(frame)
    }, { firstVisit })
    try {
      await page.goto(fixture.origin)
      await expect(page.getByRole('main').getByRole('link', { name: 'Lost', exact: true })).toBeVisible()
      await page.waitForTimeout(3500)
      const metrics = await page.evaluate(() => {
        const { frames, ...data } = window.finnMeasured
        frames.sort((a, b) => a - b)
        return { ...data, frameP95Ms: frames[Math.floor(frames.length * .95)], frameCount: frames.length,
          jsTransferBytes: performance.getEntriesByType('resource').filter(r => /\.js$/.test(new URL(r.name).pathname)).reduce((sum, r) => sum + r.encodedBodySize, 0) }
      })
      await writeFile(`test-results/final-readiness/startup-${firstVisit ? 'fresh' : 'returning'}.json`, JSON.stringify({
        ...metrics, cpuSlowdown: 4, latencyMs: 100, downloadBytesPerSec: 200000, firstVisit,
        scope: 'Chromium emulation on this workstation; one sample, not physical Android or production capacity',
      }, null, 2))
      expect(metrics.lcp).toBeGreaterThan(0)
      expect(metrics.cls).toBeLessThan(.1)
    } finally { await context.close() }
  })
}
