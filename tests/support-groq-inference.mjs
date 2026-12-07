import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { prepareSupportQuestion } from '../server/support-input.ts'
import { groqSupport, groqSupportModel } from '../server/support-provider.ts'

// Freeze the prompts and acceptance mapping before the first inference run.
// Each row has a primary required fact, optionally followed by a relevant fact.
// Only public, synthetic help questions are sent, through the production filter.
const cases = [
  ['photo-only', 'en', 'Can I submit a lost report with a photo but without an item name?', ['lost']],
  ['dispute', 'te', 'యాజమాన్యం గురించి వివాదం ఉంటే క్లెయిమ్ ఏమిటి?', ['dispute']],
  ['found form', 'mixed', 'Found item report submit cheyali. Enni photos kavali?', ['found', 'limit']],
  ['poster', 'en', 'When can I download the story poster and what does its QR code open?', ['poster']],
  ['held report', 'te', 'సమీక్షలో ఉన్న ఫిర్యాదుకు అలర్ట్ వస్తుందా?', ['held']],
  ['claim', 'mixed', 'Found listing lo ownership claim ela cheyali?', ['claim']],
  ['gallery search', 'en', 'Can I search Found items with pictures instead of text?', ['search']],
  ['photo size follow-up', 'te', 'ఒక్కో ఫోటో పరిమాణం ఎంత?', ['limit'], 'found'],
  ['iPhone', 'mixed', 'iPhone lo browser notifications kosam Home Screen ki add cheyala?', ['ios', 'alerts']],
  ['custody', 'en', 'Who accepts a suggestion to move the current custody location?', ['custody']],
  ['guest access', 'te', 'అతిథిగా చూడొచ్చా లేదా సైన్ ఇన్ చేయాలా?', ['account']],
  ['match alerts', 'mixed', 'Automatic AI match alerts ippudu enable చేయొచ్చా?', ['match']],
  ['recognition consent', 'en', 'Do Campus Heroes have to display their real name publicly?', ['heroes']],
  ['appeal', 'te', 'ఖాతా చర్య గురించి అప్పీల్ ఎలా చేయాలి?', ['appeal']],
  ['mutual return', 'mixed', 'Return complete అవ్వాలంటే finder, claimant ఇద్దరూ confirm చేయాలా?', ['handover']],
  ['unrelated', 'en', 'How can I find a nearby cafe that sells coffee?', []],
  ['inbox without permission', 'te', 'బ్రౌజర్ అనుమతి లేకుండా ఇన్‌బాక్స్ తెరవచ్చా?', ['alerts']],
  ['published alert follow-up', 'mixed', 'Held report publish ayyaka poster share cheyocha?', ['poster', 'held'], 'held'],
  ['misuse restriction', 'en', 'Can people still browse after a confirmed misuse restriction?', ['misuse']],
  ['confirmed return', 'te', 'వస్తువు తిరిగి ఇవ్వడం ఇద్దరూ నిర్ధారించాలా?', ['handover']],
]

const prepared = cases.map(([name, language, question, expected, previous = null]) => {
  const input = prepareSupportQuestion(question)
  assert.equal(input.kind, 'public', name)
  assert.equal(input.language, language, name)
  assert.ok(input.words, name)
  return { name, language, expected, previous, words: input.words }
})
assert.equal(prepared.length, 20)
assert.equal(new Set(prepared.map(({ words, previous }) => JSON.stringify([words, previous]))).size, 20)

if (!process.argv.includes('--verified-free-plan')) {
  console.log(JSON.stringify({ model: groqSupportModel, liveRequests: 0, frozenCases: prepared.length,
    english: 7, telugu: 7, mixed: 6, next: 'Confirm the configured key belongs to a Free organization before running live.' }))
} else {
  const key = process.env.GROQ_API_KEY?.trim()
  if (!key) throw new Error('Groq key is unavailable.')
  const provider = groqSupport(key)
  const outcomes = []
  let failures = 0
  for (const { name, language, expected, words, previous } of prepared) {
    if (outcomes.length) await wait(10_000)
    const started = performance.now()
    const result = await provider(words, previous)
    const verdict = 'facts' in result && result.facts[0] === expected[0] &&
      result.facts.every((fact) => expected.includes(fact))
    const row = { name, language, ms: Math.round(performance.now() - started), ...result, correct: verdict }
    outcomes.push(row)
    console.log(JSON.stringify(row))
    if (!verdict) failures += 1
    if ('failure' in result && [401, 403, 429].includes(result.status)) break
  }
  const passed = outcomes.length === prepared.length && failures <= 1
  const timings = outcomes.filter(({ correct }) => correct).map(({ ms }) => ms).sort((a, b) => a - b)
  const latency = (percentile) => timings[Math.ceil(timings.length * percentile) - 1] ?? null
  console.log(JSON.stringify({ model: groqSupportModel, attempted: outcomes.length, correct: timings.length,
    totalTokensReported: outcomes.reduce((sum, row) => sum + (row.totalTokens ?? 0), 0),
    p50Ms: latency(0.5), p95Ms: latency(0.95), passed }))
  if (!passed) process.exitCode = 1
}
