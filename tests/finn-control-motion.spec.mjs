import { expect, test } from '@playwright/test'
import { startReportingFixture } from './reporting-fixture.mjs'

let fixture
test.beforeAll(async () => { fixture = await startReportingFixture({ activity: true }) })
test.afterAll(async () => { await fixture?.close() })

const face = '.capsule-surface,.profile-link-surface'
const electricBlue = 'rgb(37, 77, 255)'

async function controlPaint(locator) {
  return locator.evaluate((control, selector) => {
    const visual = control.querySelector(selector) || control
    const style = getComputedStyle(visual)
    return [style.backgroundColor, style.color, getComputedStyle(visual, '::before').backgroundColor,
      getComputedStyle(visual, '::after').backgroundColor]
  }, face)
}

async function enterFromLeft(page, locator, { minimum = 2, liquid = false } = {}) {
  // Route preloading can expose controls before the parent dialog has finished
  // expanding. Measure the settled hit target, not its in-flight bounding box.
  await locator.evaluate(async control => {
    const panel = control.closest('dialog')
    if (panel) await Promise.all(panel.getAnimations().map(animation => animation.finished.catch(() => undefined)))
  })
  await locator.scrollIntoViewIfNeeded()
  await page.mouse.move(1, 1)
  const restingPaint = await controlPaint(locator)
  const box = await locator.boundingBox()
  await page.mouse.move(box.x + Math.min(14, box.width * .12), box.y + box.height * .36)
  await expect(locator).toHaveAttribute('data-finn-active', 'true')
  await expect.poll(() => locator.evaluate((control, selector) => {
    const visual = control.querySelector(selector) || control
    const matrix = new DOMMatrixReadOnly(getComputedStyle(visual).transform)
    return Math.hypot(matrix.e, matrix.f)
  }, face)).toBeGreaterThan(minimum)
  if (liquid) await expect(locator).toHaveAttribute('data-liquid', 'active')
  else {
    await expect(locator).not.toHaveAttribute('data-liquid')
    const paint = await controlPaint(locator)
    expect(paint).toEqual(restingPaint)
    expect(paint).not.toContain(electricBlue)
  }
  return box
}

test('delegated motion covers the shell, Lost form, gallery and dynamic support dialog', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
  await page.goto(fixture.origin)
  const home = page.getByRole('main')
  for (const title of ['Lost','Found']) {
    const capsule = home.getByRole('link', { name: title, exact: true })
    await enterFromLeft(page, capsule, { liquid: true })
    await expect(capsule.locator('.capsule-liquid')).toHaveCSS('background-color', electricBlue)
  }
  await enterFromLeft(page, home.getByRole('link', { name: 'Found items', exact: true }))
  await enterFromLeft(page, page.getByRole('link', { name: 'Campus Heroes', exact: true }))
  const bell = page.getByRole('link', { name: 'Notifications' })
  const box = await enterFromLeft(page, bell)
  await expect(bell).toHaveAttribute('data-finn-motion', 'surface')
  expect(await bell.evaluate((element, box) => {
    const point = (dx) => document.elementFromPoint(box.x + dx, box.y + box.height / 2)?.closest('a') === element
    return [point(-3), point(2), point(box.width - 2), point(box.width + 3)]
  }, box)).toEqual([false, true, true, false])
  await page.keyboard.press('Tab')
  await bell.focus()
  await expect(bell).toHaveCSS('outline-color', electricBlue)
  await expect(bell).toHaveCSS('outline-style', 'solid')
  await enterFromLeft(page, page.getByRole('link', { name: 'Your profile' }))
  const dock = page.getByRole('navigation', { name: 'Main navigation' })
  await enterFromLeft(page, dock.getByRole('link', { name: 'Home', exact: true }))
  const support = page.getByRole('link', { name: 'FINN support' })
  await enterFromLeft(page, support)
  await support.click()
  const dialog = page.getByRole('dialog')
  const shortcuts = dialog.locator('.support-shortcuts button').first()
  await enterFromLeft(page, shortcuts)
  await shortcuts.click()
  const close = dialog.getByRole('button', { name: 'Close support' })
  await enterFromLeft(page, close)
  await close.click()
  await expect(support).toBeFocused()
  await dock.getByRole('link', { name: 'Found items' }).click()
  const photoSearch = page.getByRole('button', { name: 'Search by photo' })
  await enterFromLeft(page, photoSearch, { minimum: 4 })
  await photoSearch.click()
  await expect(page.getByText('Photo search is unavailable. You can search by text.')).toBeVisible()
  await page.goto(fixture.origin + '/campus-heroes')
  await enterFromLeft(page, page.getByRole('link', { name: 'Your Campus Hero card' }))
  await page.goto(fixture.origin + '/lost')
  const name = page.getByLabel('Item name')
  await name.hover()
  await expect(name).not.toHaveAttribute('data-finn-motion')
  await name.fill('Synthetic test calculator')
  const next = page.getByRole('button', { name: 'Continue' })
  await enterFromLeft(page, next, { liquid: true })
  await next.click()
  const disclosure = page.getByRole('button', { name: 'Report privacy details' })
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  await enterFromLeft(page, disclosure)
  await disclosure.focus()
  await page.keyboard.press('Enter')
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator('.lost-privacy .privacy-preview')).toBeVisible()
  await page.keyboard.press('Space')
  await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.lost-privacy .privacy-preview')).toBeHidden()
})

test('touch compression releases without navigating on cancellation and reduced motion leaves controls fixed', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  try {
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
    await page.goto(fixture.origin)
    const found = page.getByRole('link', { name: 'Found items', exact: true }).first()
    const restingPaint = await controlPaint(found)
    const box = await found.boundingBox()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 16, y: box.y + box.height / 2 }] })
    await expect(found).toHaveAttribute('data-pressed', 'true')
    await expect(found).not.toHaveAttribute('data-liquid')
    expect(await controlPaint(found)).toEqual(restingPaint)
    await expect.poll(() => found.evaluate((link) => new DOMMatrixReadOnly(getComputedStyle(link).transform).a)).toBeLessThan(.96)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect(found).not.toHaveAttribute('data-pressed')
    await expect.poll(() => found.evaluate((link) => new DOMMatrixReadOnly(getComputedStyle(link).transform).a)).toBe(1)
    await expect(page).toHaveURL(fixture.origin + '/')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: box.x + 16, y: box.y + box.height / 2 }] })
    await expect(found).toHaveCSS('transform', 'none')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page).toHaveURL(/\/found-items$/)
  } finally { await context.close() }
})
