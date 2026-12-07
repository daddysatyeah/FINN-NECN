// Parallel builds or browser tests can distort these measurements. Run this alone
// against each production build. The reporting fixture never contacts providers.
import { createHash } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { gzipSync } from 'node:zlib'
import { chromium, devices } from '@playwright/test'
import sharp from 'sharp'
import { accounts, reportInput, startReportingFixture } from './reporting-fixture.mjs'

const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]
const round = (value) => Math.round(value * 1000) / 1000
const fixture = await startReportingFixture({ recovery: true })
const browser = await chromium.launch({ channel: 'chrome' })
try {
  const owner = await fixture.session(accounts.a)
  // Fixed procedural texture, no campus or user images.
  const size = 1440
  const rgb = Buffer.alloc(size * size * 3)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 3
      const texture = ((x * 13 + y * 23) ^ (x * y >> 4)) & 127
      rgb[offset] = 56 + texture
      rgb[offset + 1] = 32 + (y % 64) + texture
      rgb[offset + 2] = 25 + (x % 80) + texture
    }
  }
  const photo = await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 80 }).toBuffer()
  for (let n = 1; n <= 8; n++) {
    const saved = await fixture.submit(owner, reportInput('found', {
      name: 'Benchmark calculator ' + n, location: 'Test room', custody: 'Test desk',
    }), [photo])
    await fixture.allowFixturePublication(saved.key, { photo: true })
  }

  const bundles = await Promise.all((await readdir('dist/assets')).filter(name => /\.(js|css)$/.test(name)).map(async (name) => {
    const bytes = await readFile('dist/assets/' + name)
    return { name, bytes: bytes.length, gzip: gzipSync(bytes).length }
  }))
  const output = { chromium: browser.version(), bundles, samples: {} }

  for (const [label, options, cpu] of [
    ['desktop', { viewport: { width: 1440, height: 900 } }, 1],
    ['mobile', { ...devices['Pixel 5'], viewport: { width: 390, height: 844 } }, 4],
  ]) {
    const samples = []
    for (let n = 0; n < 3; n++) {
      await fixture.clearCounters()
      const context = await browser.newContext({ ...options, reducedMotion: 'no-preference' })
      const page = await context.newPage()
      const cdp = await context.newCDPSession(page)
      await cdp.send('Network.enable')
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 95_000,
      })
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu })
      await cdp.send('Performance.enable')
      await page.addInitScript(() => {
        const stats = { lcp: 0, cls: 0, tbt: 0, opening: [], ended: 0 }
        window.finnStats = stats
        new PerformanceObserver(list => {
          stats.lcp = list.getEntries().at(-1)?.startTime ?? stats.lcp
        }).observe({ type: 'largest-contentful-paint', buffered: true })
        new PerformanceObserver(list => {
          for (const entry of list.getEntries()) if (!entry.hadRecentInput) stats.cls += entry.value
        }).observe({ type: 'layout-shift', buffered: true })
        new PerformanceObserver(list => {
          for (const task of list.getEntries()) stats.tbt += Math.max(0, task.duration - 50)
        }).observe({ type: 'longtask', buffered: true })
        let previous = 0
        function frame(now) {
          const open = document.querySelector('.opening')
          if (open) {
            if (previous) stats.opening.push(now - previous)
            previous = now
          } else if (previous) {
            stats.ended = now
            return
          }
          if (now < 6000) requestAnimationFrame(frame)
        }
        requestAnimationFrame(frame)
      })
      await page.goto(fixture.origin)
      await page.locator('.opening').waitFor()
      await page.locator('.opening').waitFor({ state: 'detached' })
      await page.evaluate(() => document.fonts.ready)
      const cold = await page.evaluate(() => {
        const resources = performance.getEntriesByType('resource')
        const js = resources.filter(resource => /\/assets\/[^/]+\.js$/.test(resource.name))
        return {
          ...window.finnStats, fcp: performance.getEntriesByName('first-contentful-paint')[0]?.startTime,
          jsTransfer: js.reduce((sum, resource) => sum + resource.encodedBodySize, 0),
          jsDecoded: js.reduce((sum, resource) => sum + resource.decodedBodySize, 0),
          resources: resources.length,
        }
      })
      const metrics = await cdp.send('Performance.getMetrics')
      const heap = metrics.metrics.find(({ name }) => name === 'JSHeapUsedSize').value
      const screenshot = createHash('sha256').update(await page.screenshot({ animations: 'disabled' })).digest('hex')
      await page.reload()
      await page.locator('.home h1').waitFor()
      await page.evaluate(() => document.fonts.ready)
      const warmTransfer = await page.evaluate(() => performance.getEntriesByType('resource')
        .filter(resource => /\/assets\//.test(resource.name)).reduce((sum, resource) => sum + resource.transferSize, 0))
      await page.locator('.browse-link').click()
      await page.locator('.found-grid img').first().evaluate((image) => image.decode())
      await page.waitForTimeout(650)
      const photoMetrics = await page.evaluate(() => {
        const photos = performance.getEntriesByType('resource').filter(resource => /\/photo-0(?:\?|$)/.test(resource.name))
        return { count: photos.length, bytes: photos.reduce((sum, resource) => sum + resource.encodedBodySize, 0) }
      })
      const detailStart = await page.evaluate(() => performance.now())
      await page.locator('.found-grid a').first().click()
      await page.locator('.detail-visual img').first().evaluate((image) => image.decode())
      const detailMs = await page.evaluate((start) => performance.now() - start, detailStart)
      const frames = cold.opening.sort((a, b) => a - b)
      samples.push({ fcp: round(cold.fcp), lcp: round(cold.lcp), cls: round(cold.cls), tbt: round(cold.tbt),
        openingComplete: round(cold.ended), frameP95: round(frames[Math.ceil(frames.length * .95) - 1]),
        framesOver25: frames.filter(frame => frame > 25).length, frames: frames.length,
        jsTransfer: cold.jsTransfer, jsDecoded: cold.jsDecoded, resources: cold.resources, heap,
        warmTransfer, photos: photoMetrics.count, photoBytes: photoMetrics.bytes, detailMs: round(detailMs), screenshot })
      await context.close()
    }
    const summary = Object.fromEntries(Object.entries(samples[0]).map(([key, value]) => [
      key, typeof value === 'number' ? median(samples.map(sample => sample[key])) : value,
    ]))
    output.samples[label] = { cpu, summary, individual: samples }
  }
  console.log(JSON.stringify(output, null, 2))
} finally {
  await browser.close()
  await fixture.close()
}
