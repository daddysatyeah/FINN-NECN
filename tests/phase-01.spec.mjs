import { mkdir } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

const screenshotDirectory = 'test-results/phase-01'
const viewports = [
  { width: 320, height: 667, mobile: true },
  { width: 375, height: 667, mobile: true },
  { width: 390, height: 844, mobile: true },
  { width: 768, height: 1024, mobile: false },
  { width: 820, height: 1180, mobile: false },
  { width: 1280, height: 720, mobile: false },
  { width: 1440, height: 900, mobile: false },
]

for (const { width, height, mobile } of viewports) {
  test(`homepage composition and local font at ${width}×${height}`, async ({ page }) => {
    const pageErrors = []
    const nonLocal = []
    page.on('pageerror', (error) => pageErrors.push(error.message))
    page.on('request', (request) => {
      if (!request.url().startsWith('http://127.0.0.1:4173/')) nonLocal.push(request.url())
    })
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const fontResponse = page.waitForResponse((response) => response.url().endsWith('.woff2'))
    await page.goto('/')
    expect((await fontResponse).ok()).toBe(true)
    const heading = page.getByRole('heading', { name: 'Lost something?' })
    await expect(heading).toBeVisible()
    await expect(page.getByRole('main')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#FFFFFF')
    await expect(page.getByText("Let's get it back.", { exact: true })).toBeVisible()
    await expect(page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link')).toHaveCount(4)
    await expect(page.getByRole('link', { name: 'Campus Heroes', exact: true })).toBeVisible()
    await expect(page.getByRole('link', { name: 'FINN support' })).toBeVisible()

    const geometry = await page.evaluate(async () => {
      const faces = await document.fonts.load('800 44px "Plus Jakarta Sans"', 'FINN')
      await document.fonts.ready
      const bounds = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON()
      return {
        font: faces.some((face) => face.status === 'loaded'),
        viewport: document.documentElement.clientWidth,
        document: document.documentElement.scrollWidth,
        heading: bounds('.home h1'),
        lost: bounds('.capsule'),
        found: bounds('.capsule-outline'),
      }
    })
    expect(geometry.font).toBe(true)
    expect(geometry.document).toBe(geometry.viewport)
    expect(geometry.heading.right).toBeLessThanOrEqual(geometry.viewport)
    expect(geometry.lost.height).toBeGreaterThanOrEqual(44)
    expect(geometry.found.height).toBeGreaterThanOrEqual(44)
    if (mobile) {
      expect(geometry.found.y).toBeGreaterThan(geometry.lost.bottom)
      expect(geometry.found.x).toBe(geometry.lost.x)
    } else {
      expect(geometry.found.y).toBe(geometry.lost.y)
      expect(geometry.found.x).toBeGreaterThan(geometry.lost.right)
    }
    expect(pageErrors).toEqual([])
    expect(nonLocal).toEqual([])

    await mkdir(screenshotDirectory, { recursive: true })
    await page.screenshot({
      path: `${screenshotDirectory}/home-${width}x${height}.png`,
      animations: 'disabled',
      fullPage: true,
    })
  })
}

test('document startup replays the curtain on reload while internal navigation skips it', async ({ page }) => {
  await page.addInitScript(() => {
    const observer = new MutationObserver(() => {
      const showing = document.querySelector('.opening')
      if (showing && !window.curtainStarted) window.curtainStarted = performance.now()
      if (!showing && window.curtainStarted && !window.curtainEnded) window.curtainEnded = performance.now()
    })
    observer.observe(document, { childList: true, subtree: true })
  })
  await page.goto('/')
  const opening = page.locator('.opening')
  await expect(opening).toBeVisible()
  await expect(opening).toHaveCSS('animation-duration', '1.75s')
  await expect(opening).toHaveCSS('pointer-events', 'none')
  await expect(opening).toHaveCount(0, { timeout: 2200 })
  const duration = await page.evaluate(() => window.curtainEnded - window.curtainStarted)
  expect(duration).toBeLessThan(1880)
  expect(duration).toBeGreaterThan(1400)
  await page.reload()
  await expect(opening).toBeVisible()
  await expect(opening).toHaveCount(0, { timeout: 2200 })
  await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
})

test('desktop liquid starts at cursor entry, magnet moves, and the effect clears', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
  await page.goto('/')
  const link = page.getByRole('link', { name: 'Found', exact: true })
  const liquid = link.locator('.capsule-liquid')
  const initialClip = await liquid.evaluate((element) => getComputedStyle(element).clipPath)
  const bounds = await link.boundingBox()
  await page.mouse.move(bounds.x - 10, bounds.y + 21)
  await page.mouse.move(bounds.x + 18, bounds.y + 21)
  await expect(link).toHaveAttribute('data-liquid', 'active')
  await expect.poll(() => link.evaluate((element) => parseFloat(element.style.getPropertyValue('--origin-x')))).toBeCloseTo(18, 0)
  await expect.poll(() => link.evaluate((element) => parseFloat(element.style.getPropertyValue('--magnet-x')))).toBeLessThan(-8)
  expect(await link.boundingBox()).toEqual(bounds)
  expect(await link.evaluate((element) => {
    const { left, top, height } = element.getBoundingClientRect()
    return document.elementFromPoint(left - 1, top + height / 2)?.closest('.capsule') === element
  })).toBe(false)
  await expect.poll(() => liquid.evaluate((element) => getComputedStyle(element).clipPath)).not.toBe(initialClip)
  await page.mouse.move(2, 2)
  await expect(link).not.toHaveAttribute('data-liquid')
  await expect.poll(() => link.evaluate((element) => element.style.getPropertyValue('--magnet-x'))).toBe('')
  await expect.poll(() => link.locator('.capsule-surface').evaluate((element) => getComputedStyle(element).transform))
    .toBe('matrix(1, 0, 0, 1, 0, 0)')
})

test('mobile touch originates at the press, cancels cleanly, and opens the route on tap', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const page = await context.newPage()
    await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
    await page.goto('http://127.0.0.1:4173/')
    const link = page.getByRole('link', { name: 'Found', exact: true })
    const bounds = await link.boundingBox()
    const cdp = await context.newCDPSession(page)
    const touch = { x: bounds.x + 38, y: bounds.y + 22 }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touch] })
    await expect(link).toHaveAttribute('data-liquid', 'active')
    await expect(link).toHaveAttribute('data-pressed', 'true')
    await expect(link.locator('.capsule-liquid')).toHaveCSS('transition-duration', '0.18s')
    const pointer = await link.evaluate((element) => ({
      x: parseFloat(element.style.getPropertyValue('--origin-x')),
      y: parseFloat(element.style.getPropertyValue('--origin-y')),
      magnet: element.style.getPropertyValue('--magnet-x'),
    }))
    expect(pointer.x).toBeCloseTo(38, 0)
    expect(pointer.y).toBeCloseTo(22, 0)
    expect(pointer.magnet).toBe('')
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect(link).not.toHaveAttribute('data-liquid')
    await expect(link).not.toHaveAttribute('data-pressed')
    await expect(page).toHaveURL('http://127.0.0.1:4173/')
    await link.tap()
    await expect(page).toHaveURL(/\/found$/)
    await expect(page.getByText('Found reports aren’t available yet.')).toBeVisible()
  } finally {
    await context.close()
  }
})

test('keyboard focus, skip link, Enter navigation, and browser Back work', async ({ page }) => {
  await page.goto('/')
  const skip = page.getByRole('link', { name: 'Skip to content' })
  await expect(skip).toBeAttached()
  await page.keyboard.press('Tab')
  await expect(skip).toBeFocused()
  await expect(page.locator('.opening')).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('main')).toBeFocused()
  await expect(page).toHaveURL('http://127.0.0.1:4173/')
  await page.keyboard.press('Tab')
  const lost = page.getByRole('link', { name: 'Lost', exact: true })
  await expect(lost).toBeFocused()
  await expect(lost).toHaveCSS('outline-color', 'rgb(37, 77, 255)')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/lost$/)
  await expect(page.getByRole('heading', { name: 'Lost', exact: true })).toBeFocused()
  await expect(page.getByText('Lost reports aren’t available yet.')).toBeVisible()
  await page.goBack()
  await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeFocused()
  await expect(page.locator('.opening')).toHaveCount(0)
})

test('all later-phase navigation resolves to an honest state with direct refresh', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const links = [
    ['Lost', '/lost', 'Lost'],
    ['Found', '/found', 'Found'],
    ['Found items', '/found-items', 'Found items'],
    ['My reports', '/my-reports', 'My reports'],
    ['Campus Heroes', '/campus-heroes', 'Campus Heroes'],
    ['Notifications', '/notifications', 'Notifications'],
    ['Your profile', '/profile', 'Your profile'],
  ]
  await page.goto('/')
  for (const [link, path, title] of links) {
    await page.getByRole('link', { name: link, exact: true }).first().click()
    await expect(page).toHaveURL(`http://127.0.0.1:4173${path}`)
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await expect(page.getByRole('main').getByText(/aren’t available yet|isn’t available yet/)).toBeVisible()
    await expect(page.getByRole('main').locator('form')).toHaveCount(0)
    await page.reload()
    await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible()
    await page.getByRole('link', { name: 'Back to home' }).click()
  }
  await page.goto('/missing-route')
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible()
})

test('desktop controls stay reachable at 200 percent CSS zoom', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
  const fits = await page.evaluate(async () => {
    await document.fonts.ready
    document.documentElement.style.zoom = '2'
    return document.documentElement.scrollWidth === document.documentElement.clientWidth
  })
  expect(fits).toBe(true)
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name: 'Help' }).click()
  await expect(page.getByRole('heading', { name: 'Help & support' })).toBeVisible()
})

test('reduced motion skips the intro and disables motion without disabling navigation', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('.opening')).toHaveCount(0)
  await page.getByRole('link', { name: 'FINN support' }).hover()
  await expect(page.locator('.dyn-face')).toHaveCSS('transform', 'none')
  const found = page.getByRole('link', { name: 'Found', exact: true })
  await found.hover()
  await expect(found.locator('.capsule-surface')).toHaveCSS('transform', 'none')
  await expect(found.locator('.capsule-liquid')).toHaveCSS('transition-duration', '0s')
  await found.click()
  await expect(page.getByRole('heading', { name: 'Found', exact: true })).toBeVisible()
  await expect(page.locator('.destination-content')).toHaveCSS('animation-name', 'none')
})
