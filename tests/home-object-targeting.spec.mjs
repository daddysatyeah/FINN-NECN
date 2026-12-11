import { expect, test } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { startReportingFixture } from './reporting-fixture.mjs'

let fixture
test.beforeAll(async () => { test.setTimeout(90_000); fixture = await startReportingFixture() })
test.afterAll(async () => { await fixture?.close() })

test('all six target exclusively, overlap has hysteresis, float continues, and wordmark replays', async ({ browser }) => {
  test.setTimeout(120_000)
  const directory = 'test-results/home-object-targeting'
  await mkdir(directory, { recursive: true })
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 },
    ...(process.env.FINN_SKIP_MOTION_RECORDING === '1' ? {} : { recordVideo: { dir: directory, size: { width: 1440, height: 900 } } }) })
  let recording
  try {
    const page = await context.newPage()
    recording = page.video()
    await page.goto(fixture.origin)
    await expect(page.locator('.opening')).toHaveCount(0)
    await expect.poll(() => page.locator('.home-object').evaluateAll(nodes => nodes.every(n => Number(n.style.opacity) === 1))).toBe(true)
    await expect.poll(() => page.locator('.home-object img').evaluateAll(nodes => nodes.length === 6 && nodes.every(n => n.complete && n.naturalWidth > 0 && new URL(n.src).origin === location.origin))).toBe(true)
    const centers = await page.locator('.home-object').evaluateAll(nodes => {
      const root = nodes[0].parentElement.getBoundingClientRect()
      return nodes.map(n => ({ id: n.classList[1], x: root.left + n.offsetLeft, y: root.top + n.offsetTop }))
    })
    const evidence = []
    for (const point of centers) {
      await page.mouse.move(point.x + (point.x < 720 ? 90 : -90), point.y, { steps: 12 })
      await expect(page.locator('.home-object[data-attracted]')).toHaveCount(1)
      await expect(page.locator(`.${point.id}`)).toHaveAttribute('data-attracted', 'true')
      const face = page.locator(`.${point.id} .home-object-motion`)
      await expect.poll(() => face.evaluate(n => Math.abs(new DOMMatrixReadOnly(getComputedStyle(n).transform).m41))).toBeGreaterThan(12)
      for (const [dx, dy] of [[90, 0], [-90, 0], [0, 90], [0, -90]]) {
        await page.mouse.move(point.x + dx, point.y + dy)
        await expect(page.locator(`.${point.id}`)).toHaveAttribute('data-attracted', 'true')
        await expect.poll(() => face.evaluate((n, axis) => {
          const m = new DOMMatrixReadOnly(getComputedStyle(n).transform)
          return axis === 'x' ? Math.abs(m.m41) : Math.abs(m.m42)
        }, dx ? 'x' : 'y')).toBeGreaterThan(20)
      }
      evidence.push({ object: point.id, exclusive: true })
      await page.mouse.move(720, 10, { steps: 10 })
      await expect(page.locator('.home-object[data-attracted]')).toHaveCount(0)
    }
    const air = centers[0], headphones = centers[1]
    await page.mouse.move(air.x, air.y)
    await expect(page.locator('.object-airpods')).toHaveAttribute('data-attracted', 'true')
    const midpoint = { x: (air.x + headphones.x) / 2, y: (air.y + headphones.y) / 2 }
    for (const jitter of [-3, 3, -2, 2, 0]) {
      await page.mouse.move(midpoint.x + jitter, midpoint.y)
      await expect(page.locator('.home-object[data-attracted]')).toHaveCount(1)
      await expect(page.locator('.object-airpods')).toHaveAttribute('data-attracted', 'true')
    }
    await page.mouse.move(headphones.x, headphones.y)
    await expect(page.locator('.object-headphones')).toHaveAttribute('data-attracted', 'true')
    await expect(page.locator('.object-airpods')).not.toHaveAttribute('data-attracted')
    await page.mouse.move(720, 10)
    await expect(page.locator('.home-object[data-attracted]')).toHaveCount(0)
    const sample = () => page.locator('.home-object-motion').evaluateAll(nodes => nodes.map(n => new DOMMatrixReadOnly(getComputedStyle(n).transform).m42))
    const samples = [await sample()]
    for (let i = 0; i < 3; i++) { await page.waitForTimeout(600); samples.push(await sample()) }
    for (let i = 0; i < 6; i++) expect(Math.max(...samples.map(s => s[i])) - Math.min(...samples.map(s => s[i]))).toBeGreaterThan(.5)
    await page.getByRole('link', { name: 'FINN home', exact: true }).click()
    await expect(page.locator('.brand-reveal')).toBeVisible()
    expect(await page.locator('.home-object').evaluateAll(nodes => nodes.every(n => Number(n.style.opacity) < .05))).toBe(true)
    await page.screenshot({ path: `${directory}/replay-reset.png` })
    await expect(page.locator('.brand-reveal')).toHaveCount(0)
    await expect.poll(() => page.locator('.home-object').evaluateAll(nodes => nodes.every(n => Number(n.style.opacity) === 1))).toBe(true)
    await page.waitForTimeout(700)
    await page.screenshot({ path: `${directory}/settled.png` })
    await writeFile(`${directory}/evidence.json`, JSON.stringify({ checks: evidence, overlapHysteresis: true, independentFloat: true, replay: true }, null, 2))
  } finally {
    await context.close()
    if (recording) await recording.saveAs(`${directory}/exclusive-targets-and-replay.webm`)
  }
})
