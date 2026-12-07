import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { openModel } from '../server/matching/model.ts'
import { assessByModality, rankByModality } from '../server/matching/modality.ts'
import { assessFinal, finalPolicy, finalPolicyVersion } from '../server/matching/final-policy.ts'
import { modalityPolicy } from '../server/matching/policy.ts'
import { describedHue } from '../server/matching/rank.ts'
import { acquireViews, modes, photoCorpus, testPhoto } from './matching-photographs.mjs'
import { evaluationGallery, evaluationQueries } from './phase-09-corpus.mjs'

const output = new URL('../test-results/phase-09/', import.meta.url)
const evidence = (name) => new URL(name + '.json', output)
const hash = (value) => createHash('sha256').update(value).digest('hex')
const policyHash = hash(await readFile(new URL('../server/matching/final-policy.ts', import.meta.url)))
const corpusHash = hash(JSON.stringify({ evaluationGallery, evaluationQueries }))
const previous = new Set(['calibration', 'independent', 'modality-independent']
  .flatMap((split) => photoCorpus(split).queries.map((row) => row.id)))
assert.equal(new Set(evaluationQueries.map((row) => row.id)).size, 60)
assert.ok(evaluationQueries.every((row) => !previous.has(row.id)))
for (const mode of modes) {
  assert.equal(evaluationQueries.filter((q) => q.mode === mode && q.expected !== null).length, 10)
  assert.equal(evaluationQueries.filter((q) => q.mode === mode && q.expected === null).length, 10)
}

function metrics(rows, field) {
  const present = rows.filter((row) => row.expected !== null)
  const absent = rows.filter((row) => row.expected === null)
  const retrieval = present.filter((row) => row.top.includes(row.expected)).length
  const tp = present.filter((row) => row[field] === row.expected).length
  const fp = absent.filter((row) => row[field] !== null).length
  const wrongItem = present.filter((row) => row[field] !== null && row[field] !== row.expected).length
  return {
    present: present.length, absent: absent.length, retrieval, tp, fp, wrongItem,
    tn: absent.length - fp, fn: present.length - tp,
    gates: { retrieval: retrieval / present.length >= .8, acceptance: tp / present.length >= .8,
      falseAlerts: fp / absent.length <= .1 },
  }
}

await mkdir(output, { recursive: true })
if (process.argv.includes('--cache-views')) {
  await acquireViews([
    ...evaluationGallery.map((id) => [id, 0]),
    ...evaluationQueries.filter((row) => row.mode !== 'text-to-image').map(({ id, angle }) => [id, angle]),
  ])
} else if (process.argv.includes('--calibration')) {
  const prior = await readFile(new URL('../test-results/phase-042/calibration.json', import.meta.url))
  const data = JSON.parse(prior)
  const rows = data.predictions.map((row) => ({
    mode: row.mode, expected: row.expected, top: row.ranked.slice(0, 3).map(({ item }) => item),
    accepted: assessFinal(row.ranked, finalPolicy).accepted?.item ?? null,
  }))
  assert.equal(rows.length, 40)
  const freeze = { policyHash, corpusHash, policy: finalPolicy, calibrationTraceHash: hash(prior),
    byMode: Object.fromEntries(modes.map((mode) => [mode, metrics(rows.filter((row) => row.mode === mode), 'accepted')])) }
  await writeFile(evidence('calibration'), JSON.stringify(freeze, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify(freeze))
} else {
  const freeze = JSON.parse(await readFile(evidence('calibration'), 'utf8'))
  assert.equal(freeze.policyHash, policyHash)
  assert.equal(freeze.corpusHash, corpusHash)
  await assert.rejects(readFile(evidence('independent')), { code: 'ENOENT' })
  const toMiB = (bytes) => Math.round(bytes / 1024 / 1024 * 10) / 10
  const before = process.memoryUsage().rss
  const cpu = process.cpuUsage()
  const started = performance.now()
  const model = await openModel()
  const startup = performance.now() - started
  let peak = process.memoryUsage().rss
  const samples = { gallery: [], text: [], photo: [], combined: [], ranking: [] }
  const photos = []
  async function infer(input, text, sample) {
    const start = performance.now()
    const visual = input ? await model.image(input) : null
    const result = { image: visual?.vector, attributes: visual?.attributes ?? {}, structure: visual?.structure,
      text: text ? await model.text('a photo of ' + text) : undefined, textHue: text ? describedHue(text) : undefined }
    samples[sample].push(performance.now() - start)
    peak = Math.max(peak, process.memoryUsage().rss)
    return result
  }
  async function picture(id, angle) {
    const photo = await testPhoto(id, angle)
    photos.push({ id, angle, sha256: photo.inputHash })
    return photo.image
  }
  const rows = []
  try {
    const candidates = []
    for (const id of evaluationGallery) {
      candidates.push({ item: id, signals: await infer(await picture(id, 0), null, 'gallery') })
    }
    for (const query of evaluationQueries) {
      const mode = query.mode
      const image = mode === 'text-to-image' ? null : await picture(query.id, query.angle)
      const signals = await infer(image, mode === 'image-to-image' ? null : query.text,
        mode === 'text-to-image' ? 'text' : mode === 'image-to-image' ? 'photo' : 'combined')
      const start = performance.now()
      const ranked = rankByModality(signals, candidates)
      const before = assessByModality(ranked, modalityPolicy)
      const after = assessFinal(ranked, finalPolicy)
      samples.ranking.push(performance.now() - start)
      rows.push({ id: query.id, expected: query.expected, mode, top: ranked.slice(0, 3).map(({ item }) => item),
        baseline: before.accepted?.item ?? null, baselineReason: before.reason,
        accepted: after.accepted?.item ?? null, reason: after.reason,
        evidence: ranked.slice(0, 3).map(({ item, visual, textual, structure, hueConflict, reportedHueConflict, itemTypeConflict }) =>
          ({ item, visual, textual, structure, hueConflict, reportedHueConflict, itemTypeConflict })) })
    }
  } finally { await model.close() }
  const describe = (times) => {
    const order = [...times].sort((a, b) => a - b)
    return { count: order.length, first: Math.round(times[0]), p50: Math.round(order[Math.ceil(.50 * order.length) - 1]),
      p95: Math.round(order[Math.ceil(.95 * order.length) - 1]) }
  }
  const byMode = Object.fromEntries(modes.map((mode) => {
    const subset = rows.filter((row) => row.mode === mode)
    return [mode, { before: metrics(subset, 'baseline'), after: metrics(subset, 'accepted') }]
  }))
  const summary = { model: model.id, policy: finalPolicyVersion, policyHash, corpusHash, byMode,
    overall: { before: metrics(rows, 'baseline'), after: metrics(rows, 'accepted') },
    timing: { startup: Math.round(startup), wall: Math.round(performance.now() - started),
      ...Object.fromEntries(Object.entries(samples).map(([key, values]) => [key, describe(values)])) },
    resources: { rssBeforeMiB: toMiB(before), peakSampledRssMiB: toMiB(peak), cpuMs: Math.round(
      Object.values(process.cpuUsage(cpu)).reduce((sum, value) => sum + value, 0) / 1000) } }
  await writeFile(evidence('independent'), JSON.stringify({ ...summary, photos, rows }, null, 2) + '\n', { flag: 'wx' })
  console.log(JSON.stringify(summary))
}
