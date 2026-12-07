// Shadow evaluation only. Runs on public benchmark attributes and never reads
// a report, uploads a photo, or affects a match or ownership decision.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { setTimeout as pause } from 'node:timers/promises'
import { groqSupportModel } from '../server/support-provider.ts'
import { assessFinal, finalPolicy } from '../server/matching/final-policy.ts'

assert.ok(process.argv.includes('--verified-free-plan'), 'Verify the existing Groq organization is on Free')
const key = process.env.GROQ_API_KEY?.trim()
assert.ok(key, 'Groq key is unavailable')
const output = new URL('../test-results/phase-09/groq-shadow.json', import.meta.url)
await assert.rejects(readFile(output), { code: 'ENOENT' })
const { predictions } = JSON.parse(await readFile(new URL('../test-results/phase-042/calibration.json', import.meta.url), 'utf8'))

function facts({ mode, ranked: [first, second] }) {
  const band = (value, moderate, high) => value === undefined ? 'missing' : value < moderate ? 'weak' : value < high ? 'moderate' : 'strong'
  return {
    mode,
    visual: band(first.visual, .77, .90),
    text: band(first.textual, .05, .10),
    geometry: first.structure.inliers < 4 ? 'missing'
      : first.structure.inliers < 6 || first.structure.coverage < .16 ? 'limited' : 'distributed',
    lead: band(second ? first.retrieval - second.retrieval : undefined, .035, .060),
    colorConflict: first.hueConflict || first.reportedHueConflict,
    itemTypeConflict: first.itemTypeConflict,
  }
}

const cases = [...new Set(predictions.map((row) => row.mode))].flatMap((mode) => {
  const rows = predictions.filter((row) => row.mode === mode && row.ranked.length > 1)
    .sort((a, b) => (a.ranked[0].retrieval - a.ranked[1].retrieval) - (b.ranked[0].retrieval - b.ranked[1].retrieval))
  const isCorrect = (row) => row.ranked[0].item === row.expected
  return [...rows.filter(isCorrect).slice(0, 2), ...rows.filter((row) => !isCorrect(row)).slice(-2)]
})
const choices = ['conflict', 'insufficient', 'corroborated']
const system = [
  'Assess the evidential strength for one possible pair of lost and found items. Input fields are coarse bands derived by an independent system.',
  'Return conflict for explicit contradictory evidence, corroborated only when strong visual similarity, distributed geometric evidence and a strong lead agree without conflict, otherwise insufficient.',
  'Text or color similarity alone does not corroborate physical identity. You cannot inspect the photos and cannot determine ownership. Do not invent details.',
].join(' ')

async function classify(attributes) {
  const signal = AbortSignal.timeout(8000)
  const started = performance.now()
  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: groqSupportModel, service_tier: 'on_demand', reasoning_effort: 'none', max_completion_tokens: 60,
        temperature: 0, stream: false,
        messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(attributes) }],
        response_format: { type: 'json_schema', json_schema: { name: 'evidence_review', strict: true,
          schema: { type: 'object', required: ['assessment'], additionalProperties: false,
            properties: { assessment: { type: 'string', enum: choices } } } } },
      }),
    })
    const latencyMs = Math.round(performance.now() - started)
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      return { failure: 'http', status: response.status, latencyMs }
    }
    const data = await response.json()
    const choice = data.choices?.[0]
    const tokens = Number.isSafeInteger(data.usage?.total_tokens) ? data.usage.total_tokens : 0
    const content = choice?.message?.content
    const result = typeof content === 'string' && content.length <= 100 ? JSON.parse(content) : {}
    if (data.model !== groqSupportModel || choice?.finish_reason !== 'stop' ||
      !result || Object.keys(result).join() !== 'assessment' || !choices.includes(result.assessment)) {
      return { failure: 'invalid', tokens, latencyMs }
    }
    return { assessment: result.assessment, tokens, latencyMs }
  } catch {
    return { failure: signal.aborted ? 'timeout' : 'transport_or_schema', latencyMs: Math.round(performance.now() - started) }
  }
}

const outcomes = []
const runs = new Map()
for (const row of cases) {
  const attributes = facts(row)
  const signature = JSON.stringify(attributes)
  if (!runs.has(signature)) {
    if (runs.size) await pause(3500)
    runs.set(signature, await classify(attributes))
  }
  const result = runs.get(signature)
  outcomes.push({ mode: row.mode, correctTop: row.ranked[0].item === row.expected,
    localAccept: !!assessFinal(row.ranked, finalPolicy).accepted, attributes, ...result })
  if ([401, 403, 429].includes(result.status)) break
}
const calls = [...runs.values()]
const completed = calls.filter((row) => row.assessment)
const sorted = completed.map((row) => row.latencyMs).sort((a, b) => a - b)
const summary = {
  model: groqSupportModel, cases: outcomes.length, requests: calls.length, valid: completed.length,
  failures: calls.filter((row) => row.failure), tokens: calls.reduce((sum, item) => sum + (item.tokens ?? 0), 0),
  latency: { p50: sorted[Math.ceil(.50 * sorted.length) - 1], p95: sorted[Math.ceil(.95 * sorted.length) - 1] },
  localTrue: outcomes.filter((row) => row.localAccept && row.correctTop).length,
  localFalse: outcomes.filter((row) => row.localAccept && !row.correctTop).length,
  trueAfterVeto: outcomes.filter((row) => row.localAccept && row.assessment === 'corroborated' && row.correctTop).length,
  falseAfterVeto: outcomes.filter((row) => row.localAccept && row.assessment === 'corroborated' && !row.correctTop).length,
  misleadingCorroboration: outcomes.filter((row) => row.assessment === 'corroborated' && !row.correctTop).length,
}
await writeFile(output, JSON.stringify({ ...summary, outcomes }, null, 2) + '\n', { flag: 'wx' })
console.log(JSON.stringify(summary))
