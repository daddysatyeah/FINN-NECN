import type { MatchMode } from '../../shared/phase-04.ts'
import type { EvidenceScore } from './rank.ts'

export type FinalGate = { minimum: number; gap: number; inliers: number; coverage: number }
export type FinalPolicy = Readonly<Record<MatchMode, FinalGate>>

export const finalPolicyVersion = 'phase-09-v1'
// Selected from the disjoint Phase 04 calibration traces, before Phase 09 scoring.
export const finalPolicy: FinalPolicy = {
  'text-to-image': { minimum: .06, gap: .021, inliers: 0, coverage: 0 },
  'image-to-image': { minimum: .77, gap: .06, inliers: 6, coverage: .16 },
  combined: { minimum: .77, gap: .06, inliers: 6, coverage: .16 },
}

export function assessFinal<T extends EvidenceScore>(ranked: T[], policy: FinalPolicy) {
  const [first, second] = ranked
  if (!first) return { accepted: null, reason: 'no_candidates' }
  const { mode, structure } = first
  const gate = policy[mode]
  const margin = second ? first.retrieval - second.retrieval : Infinity
  if (first.itemTypeConflict || (mode === 'combined' && first.reportedHueConflict)) {
    return { accepted: null, reason: 'attribute_conflict' }
  }
  if (mode === 'combined' && ((first.textual ?? -1) < .05 ||
    ranked.slice(1, 6).some((peer) => (peer.textual ?? -1) - (first.textual ?? -1) > .045))) {
    return { accepted: null, reason: 'modal_conflict' }
  }
  if ((mode === 'text-to-image' ? first.textual ?? -1 : first.visual ?? -1) < gate.minimum) {
    return { accepted: null, reason: 'low_similarity' }
  }
  if (margin <= gate.gap) return { accepted: null, reason: 'ambiguous' }
  if (mode !== 'text-to-image') {
    if (structure.inliers < gate.inliers || structure.coverage < gate.coverage) {
      return { accepted: null, reason: 'insufficient_photo_detail' }
    }
    // Dominant hue often shifts with lighting. Unexplained color disagreement is
    // adverse evidence and needs stronger structural corroboration.
    if (first.hueConflict && (structure.inliers < gate.inliers + 2 || structure.coverage < gate.coverage + .03)) {
      return { accepted: null, reason: 'attribute_conflict' }
    }
  }
  const evidence = mode === 'text-to-image' ? first.evidence
    : [...first.evidence.slice(0, 3), 'Several photo details line up in both views.']
  return { accepted: { ...first, evidence }, reason: 'accepted' }
}
