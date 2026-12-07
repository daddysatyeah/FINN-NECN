import { mkdir, writeFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'
import { workNextMatch } from '../server/matching/jobs.ts'
import { modelId } from '../server/matching/model-assets.ts'

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' })

test('emulated mobile shows explicit text fallback and transfers no model assets', async ({ page, context }) => {
  test.setTimeout(45_000)
  const fixture = await startReportingFixture({ matching: true })
  try {
    const [owner, finder] = await Promise.all([fixture.session(accounts.a), fixture.session(accounts.b)])
    const found = await fixture.submit(finder, reportInput('found', { name: 'Red backpack', location: 'Library', custody: 'Reception' }), [await samplePhoto()])
    await fixture.allowFixturePublication(found.key, { photo: true })
    await context.addCookies([{ name: 'finn_session', value: owner, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: `window.turnstile = {
        render(_node, options) { options.callback('report-fixture-' + crypto.randomUUID()); return 'fixture' },
        remove() {}
      }`,
    }))
    const session = await context.newCDPSession(page)
    await session.send('Network.enable')
    await session.send('Network.emulateNetworkConditions', {
      offline: false, latency: 120, downloadThroughput: 1_500_000 / 8, uploadThroughput: 750_000 / 8,
      connectionType: 'cellular3g',
    })
    await session.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    const requests = []
    page.on('request', (req) => requests.push(req.url()))
    await page.goto(fixture.origin + '/lost')
    await page.getByLabel('Item name').fill('Red backpack')
    await page.getByRole('button', { name: 'Continue' }).tap()
    const started = Date.now()
    await page.getByRole('button', { name: 'Register complaint' }).tap()
    await expect(page.getByRole('heading', { name: 'Text-only matches' })).toBeVisible()
    const displayed = Date.now() - started
    await expect(page.getByText('Image matching is unavailable.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Red backpack', exact: true })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Possible matches' })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
    const modelRequests = requests.filter((url) => /\.onnx|\.wasm|huggingface\.co|tokenizer(?:_config)?\.json/i.test(url))
    expect(modelRequests).toEqual([])
    const measured = await page.evaluate(() => ({
      navigationMs: Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd),
      totalResourceTransferBytes: performance.getEntriesByType('resource').reduce((sum, entry) => sum + entry.transferSize, 0),
    }))
    await mkdir('test-results/phase-04', { recursive: true })
    await writeFile('test-results/phase-04/mobile.json', JSON.stringify({
      viewport: '390x844', cpuThrottling: 4, downKbps: 1500, upKbps: 750, latencyMs: 120, modelTransferBytes: 0,
      submitToLabeledFallbackMs: displayed, ...measured,
    }, null, 2) + '\n')
    console.log(`Mobile emulation: 0 model bytes, ${displayed} ms submit-to-fallback, ${measured.totalResourceTransferBytes} resource bytes.`)
  } finally {
    await fixture.close()
  }
})

test('the owner can refresh and review semantic text candidates without a confirmation or alert', async ({ page, context }) => {
  const fixture = await startReportingFixture({ recovery: true })
  try {
    const [owner, finder] = await Promise.all([fixture.session(accounts.a), fixture.session(accounts.b)])
    const found = await fixture.submit(finder, reportInput('found', {
      name: 'Red backpack', location: 'Library', custody: 'Reception',
    }), [await samplePhoto()])
    await fixture.allowFixturePublication(found.key, { photo: true })
    await context.addCookies([{ name: 'finn_session', value: owner, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
    await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
      contentType: 'application/javascript',
      body: `window.turnstile = {
        render(_node, options) { options.callback('report-fixture-' + crypto.randomUUID()); return 'fixture' },
        remove() {}
      }`,
    }))
    await page.goto(fixture.origin + '/lost')
    await page.getByLabel('Item name').fill('Blue rucksack')
    await page.getByRole('button', { name: 'Continue' }).tap()
    await page.getByRole('button', { name: 'Register complaint' }).tap()
    await expect(page.getByText('Image matching is unavailable.')).toBeVisible()
    await expect(page.getByRole('link', { name: 'Red backpack', exact: true })).toHaveCount(0)

    // Isolate the UI and queue contract. Native SigLIP rank quality has its own evaluation.
    const vector = [1, ...Array(767).fill(0)]
    const model = { id: modelId, async text() { return vector },
      async image() { return { vector, attributes: { hue: 'red' }, structure: [] } } }
    const settings = { model: async () => model, media: { async download(key) { return fixture.objects.get(key) } } }
    let jobs = 0
    while (jobs < 5 && await workNextMatch(fixture.database, settings)) jobs += 1
    expect(jobs).toBeLessThan(5)
    const refresh = page.getByRole('button', { name: 'Refresh matches' })
    await refresh.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { name: 'Possible matches' })).toBeVisible()
    await expect(page.getByText('Based on your description.', { exact: false })).toBeVisible()
    await expect(page.getByText('Confirm ownership separately.')).toBeVisible()
    await expect(refresh).toBeFocused()
    await expect(page.getByRole('link', { name: 'Red backpack', exact: true })).toBeVisible()
    await page.getByRole('button', { name: 'Why this match?' }).tap()
    await expect(page.getByRole('region', { name: 'Match inspector' })).toContainText('Prominent photo colours differ')
    await page.getByRole('button', { name: 'Compare items' }).tap()
    await expect(page.getByText('No approved photo available.')).toBeVisible()
    const comparisonPhoto = page.getByRole('img', { name: 'Found item photo' })
    await expect(comparisonPhoto).toBeVisible()
    await expect.poll(() => comparisonPhoto.evaluate((image) => image.naturalWidth)).toBeGreaterThan(0)
    const { rows } = await fixture.db.query('select count(*)::int n from finn.match_notice_intents')
    expect(rows[0].n).toBe(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  } finally {
    await fixture.close()
  }
})
