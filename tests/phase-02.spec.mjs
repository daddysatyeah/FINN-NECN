import { expect, test } from '@playwright/test'

test('a stalled sign-in request releases the button with an honest retry state', async ({ page }) => {
  await page.route('**/api/session', route => route.fulfill({ json: { kind: 'guest' } }))
  await page.route('**/api/auth/google?**', () => {})
  await page.goto('/profile')
  const button = page.getByRole('button', { name: 'Continue with Google', exact: true })
  await button.click()
  await expect(button).toBeDisabled()
  await expect(page.getByText('Sign-in didn’t finish. Try again.')).toBeVisible({ timeout: 15_000 })
  await expect(button).toBeEnabled()
})

test('guest opens published item details from the browse route', async ({ page }) => {
  const item = {
    slug: 'browser-fixture',
    kind: 'found',
    name: 'Browser fixture calculator',
    description: 'Isolated browser test item',
    location: 'Fixture room',
    custody: 'Fixture office',
    recoveryState: 'open',
    createdAt: '2026-12-04T04:00:00.000Z',
  }
  await page.route('**/api/found/gallery', (route) => route.fulfill({
    json: { items: [{ ...item, photoOrdinal: null }], total: 1, nextCursor: null, cursorValid: true },
  }))
  await page.route('**/api/public/reports/browser-fixture', (route) => route.fulfill({ json: item }))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await page.getByRole('link', { name: 'Found items', exact: true }).first().click()
  await page.getByRole('link', { name: item.name }).click()
  await expect(page).toHaveURL(/\/reports\/browser-fixture$/)
  await expect(page.getByText('Currently kept at Fixture office')).toBeVisible()
})

test('onboarding keeps input after a failed save and only confirms after the server response', async ({ page }) => {
  await page.route('**/api/session', (route) => route.fulfill({
    json: { kind: 'member', profile: null, turnstileSiteKey: 'browser-fixture', nextPath: '/profile' },
  }))
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', (route) => route.fulfill({
    contentType: 'application/javascript',
    body: `window.turnstile = {
      render(_node, options) {
        document.documentElement.dataset.turnstileAppearance = options.appearance
        document.documentElement.dataset.turnstileExecution = options.execution ?? 'default'
        window.finishTestChallenge = () => options.callback('synthetic-browser-challenge')
        return 'test-widget'
      },
      remove() { delete document.documentElement.dataset.turnstileAppearance }
    }`,
  }))

  let submits = 0
  let avatarSaved = false
  await page.route('**/api/me/profile/overview', route => route.fulfill({ json: { shareHero: false, shareName: false } }))
  await page.route('**/api/me/profile/avatar', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { avatar: avatarSaved ? 'graduate-female' : null } })
    expect(route.request().postDataJSON()).toEqual({ selection: 'graduate-female', shareHero: false, shareName: false })
    avatarSaved = true
    await route.fulfill({ status: 204 })
  })
  await page.route('**/api/me/profile', async (route) => {
    const input = route.request().postDataJSON()
    expect(input.fullName).toBe('Browser Fixture')
    expect(input.rollNumber).toBe('FIXTURE-12')
    submits += 1
    if (submits === 1) await route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
    else await route.fulfill({ json: { fullName: input.fullName, rollNumber: input.rollNumber, campusVerified: false } })
  })
  await page.setViewportSize({ width: 320, height: 667 })
  await page.goto('/profile')
  await expect(page.getByText('Campus details are self-declared.')).toBeVisible()
  await page.getByLabel('Full name').fill('Browser Fixture')
  await page.getByLabel('College roll number').fill('FIXTURE-12')
  await page.getByRole('radio', { name: 'Female', exact: true }).check()
  await expect.poll(() => page.locator('.graduation-options img').evaluateAll(images => images.every(img => img.complete && img.naturalWidth > 0))).toBe(true)
  const save = page.getByRole('button', { name: 'Save profile' })
  await expect(page.locator('html')).toHaveAttribute('data-turnstile-appearance', 'interaction-only')
  await expect(page.locator('html')).toHaveAttribute('data-turnstile-execution', 'default')
  await expect(save).toBeDisabled()
  await page.evaluate(() => window.finishTestChallenge())
  await save.click()
  await expect(page.getByText('Your profile could not be saved. Try again.')).toBeVisible()
  await expect(page.getByText('Profile saved.')).toHaveCount(0)
  await expect(page.getByLabel('Full name')).toHaveValue('Browser Fixture')
  await expect(page.getByLabel('College roll number')).toHaveValue('FIXTURE-12')
  await expect(save).toBeDisabled()
  await expect(page.locator('html')).toHaveAttribute('data-turnstile-appearance', 'interaction-only')
  await page.evaluate(() => window.finishTestChallenge())
  await save.click()
  await expect(page.getByText('Profile saved.')).toBeVisible()
  expect(avatarSaved).toBe(true)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
})
