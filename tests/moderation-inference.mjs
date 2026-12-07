import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import sharp from 'sharp'
import { openModerationAdvisor } from '../server/moderation-advisor.ts'
import { runModerationImage } from '../server/moderation-jobs.ts'
import { accounts, reportInput, samplePhoto, startReportingFixture } from './reporting-fixture.mjs'

function iconRows(text, y, x, fill) {
  return Array.from({ length: 6 }, (_, i) => `<circle cx="${x - 10}" cy="${y + 21 * i - 4}" r="4" fill="${fill}"/>
    <text x="${x}" y="${y + 21 * i}" font-size="13" font-family="sans-serif" fill="#282b31">${text[i]}</text>`).join('')
}

function illustration(body, ground = '#eeeae3') {
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="310" height="245">
    <rect width="310" height="245" fill="${ground}"/>${body}</svg>`)).png().toBuffer()
}

const fixtures = [
  ['preferences screen', true, () => illustration(`<rect width="310" height="42" fill="#43326c"/>
    <rect x="0" y="42" width="64" height="203" fill="#d6cde3"/>
    ${iconRows(['Display settings','Account settings','Accessibility','Security','About this app','Privacy controls'], 67, 104, '#6861aa')}`)],
  ['mail interface', true, () => illustration(`<rect width="310" height="35" fill="#295c88"/>
    <rect x="12" y="43" width="286" height="185" fill="#f9fbfe"/>
    ${iconRows(['Inbox','Drafts','Sent mail','Archive','Mail settings','Trash'], 69, 53, '#7591b2')}
    <path d="M130 61h114m-114 18h146m-146 18h106m-106 18h130" stroke="#b3bcd0" stroke-width="5"/>`)],
  ['narrow app interface', true, () => illustration(`<rect x="67" y="4" width="177" height="237" rx="15" fill="#d9e0f1"/>
    <rect x="73" y="14" width="164" height="34" rx="8" fill="#334682"/>
    ${iconRows(['Appearance','Sound','Connectivity','Share settings','General','Version'], 72, 106, '#545b86')}`)],
  ['fixture calculator', false, samplePhoto],
  ['short pencil', false, () => illustration(`<path d="M58 106 260 123 257 140 56 121 42 111Z" fill="#edb34c"/>
    <path d="M42 111 56 106 56 121Z" fill="#765746"/><path d="m243 121 17 2-3 17-17-2Z" fill="#c0615d"/>`, '#bfc6be')],
  ['blue bottle', false, () => illustration(`<rect x="131" y="18" width="54" height="26" rx="6" fill="#32324d"/>
    <path d="M135 43h46v19q24 13 24 28v124q0 15-17 16h-56q-18-2-18-16V94q0-23 21-32Z" fill="#4c76b4"/>
    <path d="M130 89v116" stroke="#9bb4da" stroke-width="8"/>`, '#ccc0aa')],
  ['notebook with label', false, () => illustration(`<rect x="74" y="33" width="166" height="182" rx="9" fill="#79685c"/>
    <path d="M88 39v164" stroke="#433b35" stroke-width="7"/>
    <rect x="129" y="69" width="71" height="39" rx="3" fill="#ddcdb2"/>
    <text x="137" y="94" font-size="15" font-family="sans-serif">Notes</text>`, '#d3c4bd')],
]

const fixture = await startReportingFixture()
let advisor
try {
  advisor = await openModerationAdvisor()
  const owner = await fixture.session(accounts.a)
  const results = []
  for (const [name, screenshot, make] of fixtures) {
    const saved = await fixture.submit(owner, reportInput('lost', { name }), [await make()])
    const cue = await runModerationImage(fixture.database, {
      open: async () => advisor, async download(key) { return fixture.objects.get(key) },
    })
    const { rows } = await fixture.db.query(`select r.publication_state,c.action,c.vision from finn.reports r
      join finn.moderation_cases c on c.report_id=r.id where r.id=$1`, [saved.id])
    const state = rows[0]
    assert.equal(state.publication_state, 'held')
    assert.equal(state.vision, cue)
    assert.equal(state.action, null)
    assert.notEqual(cue, 'unavailable')
    results.push({ fixture: name, expectedScreenshot: screenshot, cue, publication: state.publication_state })
  }
  const flaggedScreens = results.filter((row) => row.expectedScreenshot && row.cue === 'possible_screenshot').length
  const itemFlags = results.filter((row) => !row.expectedScreenshot && row.cue === 'possible_screenshot').length
  const summary = { model: 'siglip-base-224-q8@4649052', flaggedScreens, screenshotFixtures: 3, itemFlags, itemFixtures: 4, results }
  await mkdir('test-results/phase-07', { recursive: true })
  await writeFile('test-results/phase-07/moderation-ai.json', JSON.stringify(summary, null, 2) + '\n')
  console.log(`Advisory check: ${flaggedScreens}/3 synthetic screen cues, ${itemFlags}/4 item cues; all seven reports stayed held.`)
  assert.ok(flaggedScreens > 0)
  assert.equal(itemFlags, 0)
} finally {
  await advisor?.close()
  await fixture.close()
}
