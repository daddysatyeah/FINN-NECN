import { access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import { privateAvatarPages } from '../server/private-avatar-art.ts'
import { prepareHeroReturn } from './hero-card-fixture.mjs'
import { accounts, startReportingFixture } from './reporting-fixture.mjs'

const root = process.env.FINN_PRIVATE_AVATAR_ART_DIR ?? join(tmpdir(), 'finn-graduation-avatars')
let fixture
let art
test.describe.configure({ timeout: 90_000 })
test.beforeAll(async () => {
  test.setTimeout(90_000)
  art = await Promise.all(['graduate-female', 'graduate-male'].map((id) => access(join(root, id + '.png'))))
    .then(() => privateAvatarPages(root), () => undefined)
  fixture = await startReportingFixture({ localReview: true, pageProvider: art })
})
test.afterAll(async () => { await fixture?.close() })

test('the homepage does not request artwork and guests need to sign in before choosing', async ({ page }) => {
  const artRequests = []
  page.on('request', (req) => { if (new URL(req.url()).pathname.startsWith('/avatar-art/')) artRequests.push(req.url()) })
  await page.goto(fixture.origin)
  await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
  expect(artRequests).toEqual([])
  await page.goto(fixture.origin + '/avatar-studio')
  await expect(page).toHaveURL(fixture.origin + '/avatar')
  await expect(page.getByRole('link', { name: 'Sign in to choose an avatar' })).toBeVisible()
  await expect(page.getByRole('radio')).toHaveCount(0)
})

test('only the two original PNGs are served by the local provider', async ({ request }) => {
  test.skip(!art, 'Requires the two user-selected PNGs in the private cache')
  for (const [id, hash] of [
    ['graduate-female', '8a18123953173e339dedfe451c5aed39dac77682f252e384194e50134f0b3df4'],
    ['graduate-male', 'ad385e3188cf6d2d85bb7a69ae26d5546c8bb568f55635e9ccbe89ce014b9f14'],
  ]) {
    const url = fixture.origin + '/avatar-art/' + id + '.png'
    const response = await request.get(url)
    expect(response.ok()).toBeTruthy()
    expect(response.headers()['content-type']).toBe('image/png')
    expect(createHash('sha256').update(await response.body()).digest('hex')).toBe(hash)
    expect((await request.get(url, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status()).toBe(404)
  }
  expect((await request.get(fixture.origin + '/avatar-art/graduate-unapproved.png')).status()).toBe(404)
})

test('keyboard and touch can save a new choice, reload it, and see it in the profile', async ({ browser }) => {
  test.skip(!art, 'Requires the two user-selected PNGs in the private cache')
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    const session = await fixture.session(accounts.a)
    await context.addCookies([{ name: 'finn_session', value: session, url: fixture.origin, httpOnly: true }])
    const page = await context.newPage()
    await page.goto(fixture.origin + '/avatar')
    const choices = page.getByRole('group', { name: 'Choose your avatar' })
    await expect(choices.getByRole('radio')).toHaveCount(2)
    await expect.poll(() => choices.locator('img').evaluateAll((images) =>
      images.length === 2 && images.every((image) => image.naturalWidth > 0))).toBe(true)
    await page.getByRole('radio', { name: 'Female' }).focus()
    await page.keyboard.press('Space')
    await page.getByRole('button', { name: 'Save avatar' }).tap()
    await expect(page.getByRole('status')).toHaveText('Avatar saved.')
    const account = page.getByRole('link', { name: 'Your profile' })
    await expect(account.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-female.png')
    await page.reload()
    await expect(page.getByRole('radio', { name: 'Female' })).toBeChecked()
    await page.getByRole('radio', { name: 'Male', exact: true }).tap()
    await page.getByRole('button', { name: 'Save avatar' }).tap()
    await expect(page.getByRole('status')).toHaveText('Avatar saved.')
    await expect(account.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
    const bounds = await account.boundingBox()
    const cdp = await context.newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bounds.x + 12, y: bounds.y + 16 }] })
    await expect(account).toHaveAttribute('data-pressed', 'true')
    await expect.poll(() => account.locator('.profile-link-surface').evaluate((element) =>
      new DOMMatrix(getComputedStyle(element).transform).a)).toBeLessThan(.96)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await expect(account).not.toHaveAttribute('data-pressed')
    await expect(page).toHaveURL(/\/avatar$/)
    await account.tap()
    await expect(page.locator('.profile-heading .campus-avatar img')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
    await page.getByRole('link', { name: 'Your avatar', exact: true }).tap()
    await expect(page.getByRole('radio', { name: 'Male', exact: true })).toBeChecked()
    for (const width of [320, 375, 390, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 860 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
  } finally { await context.close() }
})

test('a verified finder avatar keeps consent, motion and the shell’s functional icons separate', async ({ browser }) => {
  test.skip(!art, 'Requires the two user-selected PNGs in the private cache')
  const { finder, call, complete } = await prepareHeroReturn(fixture)
  await complete()
  const owner = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  const guest = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
  try {
    await owner.addCookies([{ name: 'finn_session', value: finder, url: fixture.origin, httpOnly: true }])
    const page = await owner.newPage()
    const other = await guest.newPage()
    await page.goto(fixture.origin + '/campus-heroes')
    await other.goto(fixture.origin + '/campus-heroes')
    const account = page.getByRole('link', { name: 'Your profile' })
    const privateCard = page.getByRole('link', { name: 'Your Campus Hero card' })
    const publicRow = other.locator('.hero-entry')
    await expect(account.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
    await expect(privateCard.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
    expect(await privateCard.evaluate((link) => {
      const portrait = link.querySelector('img').getBoundingClientRect()
      const arrow = link.querySelector(':scope > svg').getBoundingClientRect()
      return portrait.right < arrow.left && Math.abs(portrait.y + portrait.height / 2 - arrow.y - arrow.height / 2) < 1
    })).toBe(true)
    await expect(publicRow.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-male.png')
    await expect(other.getByRole('link', { name: 'Your profile' }).locator('img')).toHaveCount(0)
    await expect(other.getByRole('link', { name: 'Your Campus Hero card' }).locator('img')).toHaveCount(0)
    await expect(page.getByRole('link', { name: 'Notifications' }).locator('svg')).toHaveCount(1)
    await expect(page.getByRole('navigation', { name: 'Main navigation' }).locator('svg')).toHaveCount(4)

    const target = await account.boundingBox()
    await page.mouse.move(target.x + 4, target.y + 12)
    await expect.poll(() => account.evaluate((el) => parseFloat(el.style.getPropertyValue('--magnet-x')))).toBeLessThan(-7)
    expect(await account.boundingBox()).toEqual(target)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(account.locator('.profile-link-surface')).toHaveCSS('transform', 'none')
    await account.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/profile$/)

    const saved = await call('/api/me/profile/avatar', { session: finder, method: 'PUT', body: {
      selection: 'graduate-female', shareHero: false, shareName: false,
    } })
    expect(saved.status).toBe(204)
    await page.goto(fixture.origin + '/campus-heroes')
    await other.reload()
    await expect(account.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-female.png')
    await expect(privateCard.locator('img')).toHaveAttribute('src', '/avatar-art/graduate-female.png')
    await expect(other.getByText('No heroes yet.')).toBeVisible()
    await expect(publicRow).toHaveCount(0)
  } finally { await Promise.all([owner.close(), guest.close()]) }
})
