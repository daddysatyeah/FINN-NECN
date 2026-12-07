import { expect, test } from '@playwright/test'
import { startReportingFixture } from './reporting-fixture.mjs'

test('the Dynamic Bar Ask FINN form displays localized grounded answers and falls back in place', async ({ browser }) => {
  test.setTimeout(45_000)
  const calls = []
  const replies = [{ facts: ['held'] }, { facts: ['poster'] }, { failure: 'timeout' }, { facts: ['found'] }]
  const fixture = await startReportingFixture({ supportProvider: async (words, context) => {
    calls.push({ words, context })
    return replies.shift()
  } })
  const page = await browser.newPage({ viewport: { width: 320, height: 720 }, hasTouch: true, reducedMotion: 'reduce' })
  try {
    await page.goto(fixture.origin)
    await page.getByRole('link', { name: 'FINN support' }).tap()
    const panel = page.getByRole('dialog', { name: 'Ask FINN' })
    const input = panel.getByRole('textbox', { name: 'Ask FINN' })
    const button = panel.getByRole('button', { name: 'Ask', exact: true })
    await input.fill('సమీక్షలో ఉన్న ఫిర్యాదుకు అలర్ట్ వస్తుందా?')
    await input.press('Enter')
    await expect(page.locator('.support-answer p')).toHaveAttribute('lang', 'te')
    await expect(page.getByText(/పబ్లిక్ లింక్, పోస్టర్, QR కోడ్/)).toBeVisible()
    await expect(page.getByRole('link', { name: 'నా రిపోర్టులు చూడండి' })).toHaveAttribute('href', '/my-reports')

    await input.fill('Publish ayyaka poster share cheyocha?')
    await button.tap()
    await expect(page.getByText(/Lost complaint publish అయ్యాక poster/)).toBeVisible()
    expect(calls[1].context).toBe('held')
    await input.fill('How do I get notifications?')
    await input.press('Enter')
    await expect(page.getByText('AI support is unavailable right now. Try a topic above.')).toBeVisible()
    await panel.getByRole('button', { name: 'Notifications', exact: true }).tap()
    await expect(page.getByText(/Your in-app inbox is available/)).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    expect(calls).toHaveLength(3)
    await input.fill('How do I report a found item?')
    await input.press('Enter')
    await panel.getByRole('link', { name: 'Report a found item' }).tap()
    await expect(page).toHaveURL(fixture.origin + '/found')
    await expect(panel).toBeHidden()
    await expect(page.getByRole('heading', { name: 'What did you find?' })).toBeVisible()
  } finally {
    await page.close()
    await fixture.close()
  }
})
