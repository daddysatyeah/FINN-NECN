import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { defaultAvatar } from '../shared/phase-06.ts'

const source = process.argv[2]
if (!source) throw new Error('Pass the existing Batch 2 showcase directory.')
const output = new URL('../seminar-data/', import.meta.url)
const origin = 'http://127.0.0.1:4225'
const sources = new Map([
  ['469271.jpg', ['Xjaja~commonswiki (attributed)', 'Public domain']],
  ['170404867.jpg', ['Sinistersweet', 'CC0']],
  ['100644929.jpg', ['Hay Kranen (Husky)', 'CC0']],
  ['98070275.jpg', ['WrS.tm.pl', 'Public domain']],
  ['162565464.jpg', ['R. Henrik Nilsson', 'CC BY 4.0']],
  ['108964100.jpg', ['SGrabarczuk (WMF)', 'CC BY-SA 4.0']],
  ['178976421.jpg', ['WikiGrower1', 'CC BY 4.0']],
  ['185206246.jpg', ['Junyu-K', 'CC BY-SA 4.0']],
])
const licenseLinks = {
  CC0: 'https://creativecommons.org/publicdomain/zero/1.0/',
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
}
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const local = async (file) => JSON.parse(await readFile(join(source, file), 'utf8'))
async function publicJson(path) {
  const response = await fetch(origin + path, { redirect: 'error', signal: AbortSignal.timeout(5000) })
  if (response.status !== 200) throw new Error(`Unexpected status from the isolated showcase: ${response.status}.`)
  return response.json()
}

const [{ found }, { actual }, session, gallery, weekly, impact] = await Promise.all([
  local('items.json'), local('counts.json'), publicJson('/api/session'), publicJson('/api/found/gallery'),
  publicJson('/api/heroes'), publicJson('/api/impact'),
])
assert.deepEqual(session, { kind: 'guest' })
assert.equal(gallery.total, sources.size)
assert.equal(gallery.total, actual.openGallery)
assert.equal(weekly.length, actual.heroes)
assert.equal(impact.recovered, actual.returns)
assert.equal(impact.heroes, actual.heroes)
const heroes = weekly.map(({ name, recognizedAt, expiresAt }) => {
  assert.match(name, /^(?:Sample Finder [0-9]{2}|Campus Hero)$/)
  return { name, recognizedAt, expiresAt, avatar: defaultAvatar }
})
const manifests = []
const photos = []
const exhibits = []
const used = new Set()
for (const { slug, name, custody, createdAt, photoOrdinal, recoveryState } of gallery.items) {
  assert.match(slug, /^[A-Za-z0-9_-]{8,80}$/)
  assert.equal(photoOrdinal, 0)
  assert.equal(recoveryState, 'open')
  const entry = found.find((item) => item.name === name)
  const file = entry?.photo.file
  assert.ok(sources.has(file) && !used.has(file), 'An open report lacks a cleared image source.')
  used.add(file)
  const page = new URL(entry.photo.page)
  assert.equal(page.origin, 'https://commons.wikimedia.org')
  assert.match(page.pathname, /^\/wiki\/File:/)
  assert.equal(page.search + page.hash, '')
  const [artist, licence] = sources.get(file)
  assert.equal(licence, entry.photo.licence)
  const [item, journey] = await Promise.all([
    publicJson('/api/public/reports/' + slug), publicJson('/api/public/reports/' + slug + '/journey'),
  ])
  assert.equal(item.kind, 'found')
  assert.equal(item.name, entry.name)
  assert.equal(item.description, entry.description)
  assert.equal(item.location, entry.location)
  assert.equal(custody, entry.custody)
  assert.deepEqual(journey.photos, [0])
  const events = journey.events.map(({ type, location, at }) => {
    assert.equal(type, 'initial_custody')
    assert.equal(location, custody)
    return { type, location, at }
  })
  exhibits.push({
    item: { slug, name, custody, createdAt, photoOrdinal, recoveryState },
    report: { slug, kind: 'found', name, custody, createdAt, recoveryState, location: entry.location, description: entry.description },
    journey: { photos: [0], events },
  })
  const input = await readFile(join(source, 'asset-review', file))
  for (const [size, dimension] of [['full', 1000], ['thumb', 480]]) {
    photos.push([slug + '-' + size + '.webp', await sharp(input)
      .rotate().resize(dimension, dimension, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 82 }).toBuffer()])
  }
  const link = licenseLinks[licence]
  manifests.push(`<li><a href="${escape(page.href)}">${escape(name)}</a> by ${escape(artist)} · ${link ? `<a href="${link}">${licence}</a>` : licence}</li>`)
}
assert.equal(used.size, sources.size)
const numbers = ['found', 'lost', 'returns', 'heroes', 'tags'].map(key => actual[key])
assert.ok(numbers.every(value => Number.isSafeInteger(value) && value >= 0))
const [foundCount, lostCount, returns, heroCount, tagCount] = numbers
const credits = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Seminar showcase | FINN</title>
<main><h1>Seminar showcase</h1><p>Sample data from FINN’s isolated test workflows.</p>
<p>The source showcase contains ${foundCount} Found reports, ${lostCount} Lost reports, ${returns} completed test recoveries, ${heroCount} sample Campus Heroes and ${tagCount} sample FINN Tags. This read-only edition displays the open found items and recognition.</p>
<h2>Photo credits</h2><p>Images were resized and re-encoded. Adaptations carry their original licence terms.</p>
<ul>${manifests.join('\n')}</ul><p><a href="/">Back to FINN</a></p></main></html>`
await mkdir(output)
await Promise.all([
  writeFile(new URL('snapshot.json', output), JSON.stringify({ exhibits, heroes, impact: {
    recovered: impact.recovered, heroes: impact.heroes, medianHours: impact.medianHours,
  } })),
  writeFile(new URL('credits.html', output), credits),
  ...photos.map(([name, bytes]) => writeFile(new URL(name, output), bytes)),
])
console.log(`Exported ${exhibits.length} cleared gallery records and ${heroes.length} sample recognitions. This export has no private records, tag codes, or portraits.`)
