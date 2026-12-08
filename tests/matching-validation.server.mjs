import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validSignals, vectorLength } from '../server/matching/rank.ts'
import { assessFinal, finalPolicy } from '../server/matching/final-policy.ts'

const unit = () => Array.from({ length: vectorLength }, (_, index) => index === 0 ? 1 : 0)

test('AI feature validation accepts finite normalized dense vectors', () => {
  assert.equal(validSignals({ image: unit(), attributes: {} }), true)
  assert.equal(validSignals({ text: unit(), attributes: {} }), true)
})

test('AI feature validation rejects sparse, nonfinite and unnormalized embeddings', () => {
  const sparse = new Array(vectorLength)
  sparse[0] = 1
  const nan = unit()
  nan[1] = NaN
  const infinity = unit()
  infinity[1] = Infinity
  const invalid = [sparse, nan, infinity, [1], unit().map(() => 0)]
  for (const image of invalid) assert.equal(validSignals({ image, attributes: {} }), false)
})

function candidate(overrides = {}) {
  return {
    item: 'fixture', mode: 'image-to-image', score: .92, visual: .92,
    retrieval: .99, evidence: [], structure: { inliers: 8, coverage: .25 },
    hueConflict: false, reportedHueConflict: false, itemTypeConflict: false,
    ...overrides,
  }
}

test('photo candidate requires both similarity and structural corroboration', () => {
  assert.equal(assessFinal([candidate()], finalPolicy).accepted?.item, 'fixture')
  assert.equal(assessFinal([candidate({ visual: .5 })], finalPolicy).reason, 'low_similarity')
  assert.equal(assessFinal([candidate({ structure: { inliers: 1, coverage: .05 } })], finalPolicy).reason, 'insufficient_photo_detail')
})

test('ambiguous or contradictory matches are not accepted', () => {
  assert.equal(assessFinal([candidate(), candidate({ item: 'other', retrieval: .97 })], finalPolicy).reason, 'ambiguous')
  assert.equal(assessFinal([candidate({ itemTypeConflict: true })], finalPolicy).reason, 'attribute_conflict')
  assert.equal(assessFinal([], finalPolicy).reason, 'no_candidates')
})

test('combined matching rejects contradictory text instead of claiming a match', () => {
  const result = assessFinal([candidate({ mode: 'combined', textual: .01 })], finalPolicy)
  assert.equal(result.reason, 'modal_conflict')
  assert.equal(result.accepted, null)
})
