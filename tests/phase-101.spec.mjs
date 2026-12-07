import { expect, test } from '@playwright/test'

test('a visible authenticated shell renews once without disturbing the report page', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('finn:opening-seen', '1'))
  await page.route('**/api/me/profile/avatar', (route) => route.fulfill({ json: { avatar: null, renewAt: Date.now() - 1 } }))
  let requests = 0
  await page.route('**/api/auth/renew', async (route) => {
    expect(route.request().method()).toBe('POST')
    requests++
    await route.fulfill({ json: { renewAt: null } })
  })
  const renewed = page.waitForResponse('**/api/auth/renew')
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
  expect((await renewed).status()).toBe(200)
  await page.getByRole('link', { name: 'Lost', exact: true }).click()
  await expect(page).toHaveURL(/\/lost$/)
  expect(requests).toBe(1)
})

test('guest startup schedules no renewal request', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/me/profile/avatar', (route) => route.fulfill({ json: { avatar: null } }))
  const requests = []
  page.on('request', (request) => { if (request.url().endsWith('/api/auth/renew')) requests.push(request.method()) })
  await page.goto('/')
  await page.getByRole('link', { name: 'FINN support' }).click()
  await expect(page.getByRole('dialog', { name: 'Ask FINN' })).toBeVisible()
  await page.keyboard.press('Escape')
  expect(requests).toEqual([])
})
