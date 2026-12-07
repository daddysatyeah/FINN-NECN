import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { cpus } from 'node:os'
import { openModel } from '../server/matching/model.ts'
import { compare, decide, describedHue, retrieve, shortlist } from '../server/matching/rank.ts'
import { legacyMatchPolicy, matchPolicy, modalityPolicy } from '../server/matching/policy.ts'
import { assessByModality, manualTextCandidates, rankByModality } from '../server/matching/modality.ts'
import { modes, photoCorpus, testPhoto } from './matching-photographs.mjs'

const split = process.argv.includes('--calibration') ? 'calibration' : 'independent'
const modality = process.argv.includes('--modality')
const output = new URL(modality ? '../test-results/phase-042/' : '../test-results/phase-041/', import.meta.url)
const { gallery, queries } = photoCorpus(modality && split === 'independent' ? 'modality-independent' : split)
const tuningIds = new Set(['calibration', ...(modality ? ['independent'] : [])]
  .flatMap((source) => photoCorpus(source).queries.map((query) => query.id)))
const frozenPolicy = modality ? modalityPolicy : matchPolicy
if (split === 'independent') {
  assert.ok(queries.length >= 40 && queries.filter((query) => query.expected === null).length >= 20)
  assert.ok(queries.every((query) => !tuningIds.has(query.id)))
  assert.ok(new Set(queries.map((query) => query.id)).size === queries.length)
  const calibration = JSON.parse(await readFile(new URL('calibration.json', output), 'utf8'))
  if (modality) {
    for (const mode of modes) {
      assert.ok(queries.filter((query) => query.mode === mode && query.expected !== null).length >= 10)
      assert.ok(queries.filter((query) => query.mode === mode && query.expected === null).length >= 10)
    }
  }
  assert.deepEqual(frozenPolicy, calibration.policy, 'Use the frozen calibration policy for independent inference')
  await assert.rejects(readFile(new URL('independent.json', output)), { code: 'ENOENT' })
}
const frozenPolicyHash = createHash('sha256').update(JSON.stringify(frozenPolicy)).digest('hex')
const corpusHash = createHash('sha256').update(JSON.stringify({ gallery, queries })).digest('hex')
const timings = { gallery: [], text: [], image: [], combined: [], ranking: [] }
const rssStart = process.memoryUsage().rss
const beginning = performance.now()
const cpuStart = process.cpuUsage()
const model = await openModel()
const started = performance.now() - beginning
const rows = []
const photos = []
let firstGalleryMs = 0

async function picture(id, angle) {
  const { image, inputHash } = await testPhoto(id, angle)
  photos.push({ object: id, angle, sha256: inputHash })
  return image
}

async function infer(text, image) {
  const signals = { attributes: {} }
  if (image) {
    const { vector, attributes, structure } = await model.image(image)
    Object.assign(signals, { image: vector, attributes, structure })
  }
  if (text) {
    signals.text = await model.text(`a photo of ${text}`)
    signals.textHue = describedHue(text)
  }
  return signals
}

try {
  const items = []
  for (const { id } of gallery) {
    const image = await picture(id, 0)
    const start = performance.now()
    items.push({ item: id, signals: await infer(null, image) })
    const time = performance.now() - start
    if (items.length === 1) firstGalleryMs = time
    else timings.gallery.push(time)
  }
  for (const query of queries) {
    const image = query.mode === 'text-to-image' ? null : await picture(query.id, query.angle)
    const started = performance.now()
    const signals = await infer(query.mode === 'image-to-image' ? null : query.text, image)
    timings[query.mode === 'image-to-image' ? 'image' : query.mode === 'text-to-image' ? 'text' : 'combined']
      .push(performance.now() - started)
    const oldRanking = modality ? retrieve(signals, items) : items.flatMap(({ item, signals: other }) => {
      const score = compare(signals, other)
      return score ? [{ item, ...score }] : []
    }).sort((a, b) => b.score - a.score)
    const start = performance.now()
    const ranked = modality ? rankByModality(signals, items) : retrieve(signals, items)
    timings.ranking.push(performance.now() - start)
    const previous = modality ? decide(oldRanking, matchPolicy).accepted : null
    rows.push({ id: query.id, expected: query.expected, mode: query.mode, queryHue: signals.attributes.hue ?? signals.textHue,
      ranked, oldRanking, before: modality ? (previous ? [previous.item] : []) : shortlist(oldRanking, legacyMatchPolicy).map(({ item }) => item) })
  }
} finally {
  await model.close()
}

function calibrate(mode) {
  const sample = rows.filter((row) => row.mode === mode)
  const options = mode === 'text-to-image'
    ? { minimum: [.045, .06, .075, .09, .105, .125, .145, .175], gap: [.005, .012, .021, .032, .045, .06] }
    : mode === 'image-to-image'
      ? { minimum: [.61, .69, .73, .77, .81, .85, .89], gap: [.005, .015, .025, .04, .06],
        inliers: [4, 5, 7, 9], coverage: [.08, .12, .16] }
      : { minimum: [.44, .49, .53, .56, .59, .63], gap: [.005, .015, .025, .04, .06],
        visual: [.62, .72, .81], textual: [.015, .04, .065, .085], inliers: [4, 5, 7, 9], coverage: [.08, .12, .16] }
  const settings = Object.entries(options).reduce((sets, [key, values]) =>
    sets.flatMap((set) => values.map((value) => ({ ...set, [key]: value }))), [{}])
  let best
  for (const gate of settings) {
    let correct = 0, falseAlerts = 0, wrongItem = 0
    for (const row of sample) {
      const picked = decide(row.ranked, { [mode]: gate }).accepted?.item
      if (picked === row.expected) correct += 1
      else if (picked && row.expected === null) falseAlerts += 1
      else if (picked) wrongItem += 1
    }
    // Each calibration stratum has fewer than ten negatives. Zero false accepts
    // is the provisional limit there. Prefer the stricter of equivalent gates.
    if (falseAlerts || wrongItem) continue
    const strictness = Object.entries(gate).reduce((sum, [key, value]) =>
      sum + options[key].indexOf(value) / (options[key].length - 1), 0)
    if (!best || correct > best.correct || (correct === best.correct && strictness > best.strictness))
      best = { gate, correct, strictness }
  }
  if (!best) throw new Error(`Calibration grid failed to reject unsafe ${mode} rows`)
  return best.gate
}

function calibrateModality() {
  const review = rows.filter((row) => row.mode === 'text-to-image' && row.expected !== null)
  const manualTextMinimum = [.025, .04, .055, .07, .085, .10].findLast((floor) =>
    review.filter((row) => manualTextCandidates(row.ranked, { manualTextMinimum: floor })
      .some((item) => item.item === row.expected)).length >= .8 * review.length) ?? .025
  const acceptance = { ...matchPolicy }
  let combinedTextConflictGap = .04
  for (const mode of ['image-to-image', 'combined']) {
    const photo = mode === 'image-to-image'
    const sample = rows.filter((row) => row.mode === mode)
    let best
    for (const visual of [.74, .77, .80, .84]) {
      for (const gap of [.02, .04, .06]) {
        for (const inliers of [5, 6, 8]) {
          for (const coverage of [.12, .16]) {
            for (const textual of photo ? [undefined] : [.025, .04, .06]) {
              for (const conflictGap of photo ? [combinedTextConflictGap] : [.04, .06]) {
                const rule = photo ? { minimum: visual, gap, inliers, coverage }
                  : { minimum: .55, gap, visual, textual, inliers, coverage }
                const tested = { acceptance: { ...acceptance, [mode]: rule }, manualTextMinimum,
                  combinedTextConflictGap: conflictGap }
                const results = sample.map((row) => ({ expected: row.expected, actual: assessByModality(row.ranked, tested).accepted?.item }))
                if (results.some(({ expected, actual }) => actual && actual !== expected)) continue
                const correct = results.filter(({ expected, actual }) => expected === actual).length
                // In equal-recall zero-error settings, favor more visual corroboration.
                const strength = visual + gap + inliers / 20 + coverage + (textual ?? 0) - conflictGap
                if (!best || correct > best.correct || (correct === best.correct && strength > best.strength)) {
                  best = { rule, correct, strength, conflictGap }
                }
              }
            }
          }
        }
      }
    }
    if (!best) throw new Error(`No zero-error calibration threshold for ${mode}`)
    acceptance[mode] = best.rule
    if (!photo) combinedTextConflictGap = best.conflictGap
  }
  return { acceptance, manualTextMinimum, combinedTextConflictGap }
}

const policy = split === 'independent' ? frozenPolicy : modality ? calibrateModality()
  : Object.fromEntries(modes.map((mode) => [mode, calibrate(mode)]))
const predictions = rows.map((row) => {
  const { accepted, reason } = modality ? assessByModality(row.ranked, policy) : decide(row.ranked, policy)
  const manual = modality ? manualTextCandidates(row.ranked, policy).map(({ item }) => item) : undefined
  return { ...row, after: accepted?.item ?? null, reason, manual }
})

function metrics(group, baseline) {
  const present = group.filter((row) => row.expected !== null)
  const absent = group.filter((row) => row.expected === null)
  const decided = (row) => baseline ? row.before[0] : row.after
  const tp = present.filter((row) => decided(row) === row.expected).length
  const fp = absent.filter(decided).length
  return {
    present: present.length, absent: absent.length,
    retrievedTopThree: present.filter((row) => (baseline ? row.oldRanking : row.ranked).slice(0, 3)
      .some(({ item }) => item === row.expected)).length,
    tp, fp, tn: absent.length - fp, fn: present.length - tp,
    wrongItem: present.filter((row) => decided(row) && decided(row) !== row.expected).length,
  }
}
const before = metrics(predictions, true)
const after = metrics(predictions, false)
const text = predictions.filter((row) => row.mode === 'text-to-image')
const manual = modality ? {
  correctShortlists: text.filter((row) => row.expected && row.manual.includes(row.expected)).length,
  noMatchWithShortlist: text.filter((row) => row.expected === null && row.manual.length > 0).length,
} : undefined
function gates({ retrievedTopThree, present, tp, fp, absent }) {
  return { retrieval: retrievedTopThree / present >= .8, acceptance: tp / present >= .8, falseAlerts: fp / absent <= .1 }
}
const round = (value) => +value.toFixed(2)
const mib = (bytes) => round(bytes / 1024 / 1024)
const usage = process.cpuUsage(cpuStart)
const summary = {
  split, model: model.id, cpu: cpus()[0]?.model.trim(), gallery: gallery.length, queries: queries.length,
  policy, frozenPolicyHash, corpusHash, before, after, manual,
  textAcceptance: modality ? 'shadow only; text review does not accept or alert' : undefined,
  byMode: Object.fromEntries(modes.map((mode) => {
    const entries = predictions.filter((query) => query.mode === mode)
    const after = metrics(entries, false)
    return [mode, { before: metrics(entries, true), after, gates: gates(after) }]
  })),
  reasons: Object.fromEntries([...new Set(predictions.map((row) => row.reason))]
    .map((reason) => [reason, predictions.filter((row) => row.reason === reason).length])),
  latency: { coldMs: round(started), firstGalleryMs: round(firstGalleryMs),
    ...Object.fromEntries(Object.entries(timings).map(([name, values]) => {
      values.sort((a, b) => a - b)
      return [name, { p50Ms: round(values[Math.ceil(values.length * .5) - 1]),
        p95Ms: round(values[Math.ceil(values.length * .95) - 1]) }]
    })),
  },
  resources: { startingRssMiB: mib(rssStart), peakRssMiB: round(process.resourceUsage().maxRSS / 1024),
    cpuMs: round((usage.user + usage.system) / 1000), wallMs: round(performance.now() - beginning) },
  gates: gates(after),
}
await mkdir(output, { recursive: true })
await writeFile(new URL(`${split}.json`, output), JSON.stringify({ ...summary, photos, predictions }, null, 2) + '\n', {
  flag: split === 'independent' ? 'wx' : 'w',
})
console.log(JSON.stringify(summary, null, 2))
