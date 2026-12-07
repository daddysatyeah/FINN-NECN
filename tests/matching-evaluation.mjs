import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { performance } from 'node:perf_hooks'
import { cpus, totalmem } from 'node:os'
import { modelFiles } from '../server/matching/model-assets.ts'
import { openModel } from '../server/matching/model.ts'
import { compare, describedHue, shortlist } from '../server/matching/rank.ts'
import { legacyMatchPolicy as matchPolicy } from '../server/matching/policy.ts'
import { corpus, renderItem } from './matching-corpus.mjs'

const split = process.argv.includes('--calibration') ? 'calibration' : 'held-out'
const { gallery, queries } = corpus(split)
const modes = ['text-to-image', 'image-to-image', 'combined']
const mib = (bytes) => +(bytes / 1024 / 1024).toFixed(1)
const startingRss = process.memoryUsage().rss
const begun = performance.now()
const cpuStart = process.cpuUsage()
const model = await openModel()
const startup = performance.now() - begun
const times = { text: [], image: [], combined: [] }
const items = []
const rows = []
const attributes = { evaluated: 0, hueReported: 0, hueCorrect: 0, typeReported: 0, typeCorrect: 0 }

function countAttributes(value, target) {
  attributes.evaluated += 1
  if (value.hue) {
    attributes.hueReported += 1
    if (value.hue === target.hue) attributes.hueCorrect += 1
  }
  if (value.itemType) {
    attributes.typeReported += 1
    if (value.itemType === target.kind) attributes.typeCorrect += 1
  }
}

let firstImageMs
try {
  for (const target of gallery) {
    const photo = await renderItem(target, 'gallery')
    const start = performance.now()
    const observed = await model.image(photo)
    firstImageMs ??= performance.now() - start
    countAttributes(observed.attributes, target)
    items.push({ id: target.id, image: observed.vector, attributes: observed.attributes })
  }
  for (const query of queries) {
    const photo = query.photo && await renderItem(query.photo, 'query')
    const full = performance.now()
    const signals = { attributes: {} }
    if (query.text) {
      const start = performance.now()
      signals.text = await model.text(`a photo of ${query.text}`)
      times.text.push(performance.now() - start)
      signals.textHue = describedHue(query.text)
    }
    if (photo) {
      const start = performance.now()
      const result = await model.image(photo)
      times.image.push(performance.now() - start)
      signals.image = result.vector
      signals.attributes = result.attributes
      countAttributes(result.attributes, query.photo)
    }
    if (query.mode === 'combined') times.combined.push(performance.now() - full)
    const raw = items.flatMap((item) => {
      const scored = compare(signals, item)
      return scored ? [{ id: item.id, ...scored }] : []
    }).sort((a, b) => b.score - a.score)
    rows.push({ query: query.id, mode: query.mode, expected: query.expected, raw })
  }
} finally {
  await model.close()
}

function tune(mode) {
  const data = rows.filter((row) => row.mode === mode)
  const boundaries = [...new Set(data.flatMap((row) => row.raw.map((result) => result.score)))].sort((a, b) => a - b)
  let best = { minimum: 1, gap: 0, recall: 0 }
  for (const gap of [0, .003, .006, .012, .02, .03, .04, .06, .08]) {
    for (const minimum of [0, ...boundaries.map((value) => value + .00001)]) {
      const gate = { minimum, gap }
      const policy = { ...matchPolicy, [mode]: gate }
      const found = data.map((row) => ({ ...row, candidates: shortlist(row.raw, policy) }))
      if (found.some((row) => row.expected === null && row.candidates.length)) continue
      const recall = found.filter((row) => row.expected && row.candidates.some((item) => item.id === row.expected)).length
      if (recall > best.recall || (recall === best.recall && minimum < best.minimum)) best = { ...gate, recall }
    }
  }
  return { minimum: +best.minimum.toFixed(6), gap: best.gap }
}

const policy = split === 'calibration' ? Object.fromEntries(modes.map((mode) => [mode, tune(mode)])) : matchPolicy
const ranked = rows.map((row) => ({ ...row, accepted: shortlist(row.raw, policy) }))
function metrics(sample) {
  const present = sample.filter((row) => row.expected)
  const absent = sample.filter((row) => !row.expected)
  return {
    present: present.length, absent: absent.length,
    rawTopThree: present.filter((row) => row.raw.slice(0, 3).some((c) => c.id === row.expected)).length,
    qualifiedTopThree: present.filter((row) => row.accepted.some((c) => c.id === row.expected)).length,
    qualifiedTopOne: present.filter((row) => row.accepted[0]?.id === row.expected).length,
    falseAlerts: absent.filter((row) => row.accepted.length > 0).length,
  }
}

const overall = metrics(ranked)
if (split === 'held-out') {
  assert.ok(queries.length >= 30 && overall.absent >= 10)
  assert.ok(gallery.every((item) => item.id.startsWith('hold-')))
}
const round = (value) => +value.toFixed(1)
function timing(values) {
  const ordered = [...values].sort((a, b) => a - b)
  return { count: values.length, p50Ms: round(ordered[Math.ceil(ordered.length * .5) - 1]),
    p95Ms: round(ordered[Math.ceil(ordered.length * .95) - 1]) }
}
const usage = process.cpuUsage(cpuStart)
const summary = {
  split, model: model.id, cpu: cpus()[0]?.model.trim(), ramMiB: mib(totalmem()), modelMiB: mib(modelFiles.reduce((sum, entry) => sum + entry.size, 0)),
  gallery: gallery.length, queries: queries.length, policy, overall, byMode: Object.fromEntries(modes.map((mode) => [mode, metrics(ranked.filter((r) => r.mode === mode))])),
  attributes, latency: { coldInitMs: round(startup), firstImageIncludingPrototypesMs: round(firstImageMs),
    text: timing(times.text), image: timing(times.image), combined: timing(times.combined) },
  resources: { startingRssMiB: mib(startingRss), peakRssMiB: +(process.resourceUsage().maxRSS / 1024).toFixed(1),
    cpuMs: round((usage.user + usage.system) / 1000), wallMs: round(performance.now() - begun) },
  target: { recallPassed: overall.qualifiedTopThree / overall.present >= .8, falseAlertsPassed: overall.falseAlerts <= 1 },
}
await mkdir('test-results/phase-04', { recursive: true })
await writeFile(`test-results/phase-04/${split}.json`, JSON.stringify({ ...summary, ranked }, null, 2) + '\n')
console.log(JSON.stringify(summary, null, 2))
