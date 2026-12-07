import { existsSync } from 'node:fs'
import { chromium } from '@playwright/test'
import { accounts, startReportingFixture } from '../tests/reporting-fixture.mjs'

if (!existsSync(new URL('../dist/index.html', import.meta.url))) {
  console.error('Run npm run build before starting the local showcase.')
  process.exit(1)
}

const sandbox = await startReportingFixture({ activity: true, previewTurnstile: true })
let browser
try {
  browser = await chromium.launch({
    headless: false,
    ...(process.argv.includes('--chrome') ? { channel: 'chrome' } : {}),
  })
  const context = await browser.newContext()
  const session = await sandbox.session(accounts.a)
  await context.addCookies([{
    url: sandbox.origin, name: 'finn_session', value: session, httpOnly: true, sameSite: 'Strict',
  }])
  const page = await context.newPage()
  await page.goto(sandbox.origin)
  console.log(`FINN sample data · ${sandbox.origin}/`)
  console.log('Use the opened Chromium window. Google, live push and hosted services are disconnected.')
  await new Promise((resolve) => {
    browser.once('disconnected', resolve)
    process.once('SIGINT', resolve)
    process.once('SIGTERM', resolve)
  })
} finally {
  await browser?.close()
  await sandbox.close()
}
