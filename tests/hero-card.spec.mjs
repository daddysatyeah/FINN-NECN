import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { expect, test } from '@playwright/test'
import sharp from 'sharp'
import { decodeQrImage } from '../server/signature-qr.ts'
import { prepareHeroReturn } from './hero-card-fixture.mjs'
import { startReportingFixture } from './reporting-fixture.mjs'

test('private card consent, responsive layouts, all exports, native sharing and revocation', async ({ browser }) => {
  test.setTimeout(100_000)
  const fixture = await startReportingFixture({ localReview: true })
  const owner = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce' })
  const guest = await browser.newContext()
  try {
    const { finder, slug, complete } = await prepareHeroReturn(fixture)
    await complete()
    await owner.addCookies([{ name: 'finn_session', value: finder, url: fixture.origin, httpOnly: true, sameSite: 'Lax' }])
    await owner.addInitScript(() => {
      const createObjectURL = URL.createObjectURL.bind(URL)
      window.heroPreviewFiles = new Map()
      URL.createObjectURL = (blob) => {
        const url = createObjectURL(blob)
        if (blob instanceof File && blob.type === 'image/png') window.heroPreviewFiles.set(url, blob)
        return url
      }
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: ({ files }) => files?.length === 1 })
      Object.defineProperty(navigator, 'share', { configurable: true, value: async ({ files }) => {
        window.heroShared = files.map((file) => ({ name: file.name, type: file.type }))
      } })
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
        async writeText(value) { window.heroCopied = value },
      } })
    })
    const page = await owner.newPage()
    const publicPage = await guest.newPage()
    const requests = []
    page.on('request', (request) => requests.push(new URL(request.url()).pathname))
    await page.goto(fixture.origin + '/')
    await expect(page.getByRole('heading', { name: 'Lost something?' })).toBeVisible()
    expect(requests.some((path) => /hero-card/.test(path))).toBe(false)
    expect(requests.filter((path) => path.startsWith('/avatar-art/')).every((path) => path === '/avatar-art/graduate-male.png')).toBe(true)
    await page.goto(fixture.origin + '/reports/' + slug)
    await page.getByRole('link', { name: 'View Campus Hero card' }).click()
    await expect(page.getByRole('heading', { name: 'Campus Hero card' })).toBeVisible()
    await expect(page.locator('.hero-graphic')).toHaveCSS('animation-name', 'none')
    await expect(page.getByText('Black calculator')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Enable verification link' })).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Share hero card' })).toHaveCount(0)
    await page.getByLabel('Create a public verification link').check()
    await page.getByRole('button', { name: 'Enable verification link' }).click()
    await expect(page.getByRole('img', { name: 'Scan to verify this Campus Hero card' })).toBeVisible()
    const verification = await page.getByRole('link', { name: /Scan to verify/ }).getAttribute('href')
    await publicPage.goto(verification)
    await expect(publicPage.getByText('Verified mutual return')).toBeVisible()
    await expect(publicPage.getByText('Kiran Demo')).toHaveCount(0)
    await expect(publicPage.getByText('Black calculator')).toHaveCount(0)
    await page.getByRole('button', { name: 'Copy verification link' }).click()
    expect(await page.evaluate(() => window.heroCopied)).toBe(verification)
    await page.getByRole('radio', { name: 'Electric Blue' }).check()
    await page.getByLabel('Include the recovered item').uncheck()
    await expect(page.getByText('Black calculator')).toHaveCount(0)
    await page.getByLabel('Include the recovered item').check()
    for (const [label, height] of [['Story', 1920], ['Portrait', 1350], ['Square', 1080]]) {
      await page.getByRole('radio', { name: new RegExp(label) }).check()
      await page.getByRole('button', { name: 'Private card' }).click()
      await expect(page.locator('.hero-graphic')).toHaveCSS('aspect-ratio', `1080 / ${height}`)
      const preview = await page.locator('.hero-graphic').boundingBox()
      expect(preview.height / preview.width).toBeCloseTo(height / 1080, 2)
      await page.getByRole('button', { name: 'Shareable image' }).click()
      const publicPreview = page.getByRole('img', { name: 'Shareable Campus Hero card with FINN badge' })
      await expect(publicPreview).toBeVisible()
      expect(await publicPreview.evaluate(async (image) => {
        await image.decode()
        return [image.naturalWidth, image.naturalHeight]
      })).toEqual([1080, height])
      await expect(page.locator('.hero-graphic')).toHaveCount(0)
      const previewHash = await publicPreview.evaluate(async (image) => {
        const bytes = await window.heroPreviewFiles.get(image.src).arrayBuffer()
        const hash = await crypto.subtle.digest('SHA-256', bytes)
        return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')
      })
      const pending = page.waitForEvent('download')
      await page.getByRole('button', { name: 'Download card' }).click()
      const download = await pending
      const png = await readFile(await download.path())
      expect(createHash('sha256').update(png).digest('hex')).toBe(previewHash)
      const { width } = await sharp(png).metadata()
      expect(width).toBe(1080)
      expect((await sharp(png).metadata()).height).toBe(height)
      const qr = await sharp(png).extract({ left: 728, top: height - 322, width: 300, height: 300 }).png().toBuffer()
      expect(await decodeQrImage(qr)).toEqual({ jsQR: verification, zxing: verification })
      expect(await decodeQrImage(png)).toEqual({ jsQR: verification, zxing: verification })
    }
    await page.getByRole('button', { name: 'Share hero card' }).click()
    await expect.poll(() => page.evaluate(() => window.heroShared)).toEqual([{ name: 'FINN-Campus-Hero-square.png', type: 'image/png' }])
    await page.evaluate(() => { Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false }) })
    const fallbackDownload = page.waitForEvent('download')
    await page.getByRole('button', { name: 'Share hero card' }).click()
    expect((await fallbackDownload).suggestedFilename()).toBe('FINN-Campus-Hero-square.png')
    for (const width of [320, 375, 390, 768, 1280, 1440]) {
      await page.setViewportSize({ width, height: 860 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    }
    await page.getByRole('button', { name: 'Revoke link' }).click()
    await expect(page.getByRole('button', { name: 'Enable verification link' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Shareable image' })).toHaveCount(0)
    await publicPage.reload()
    await expect(publicPage.getByText('This verification link is unavailable, expired or revoked.')).toBeVisible()
  } finally {
    await Promise.all([owner.close(), guest.close()])
    await fixture.close()
  }
})
