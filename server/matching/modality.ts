import { decide, retrieve } from './rank.ts'
import type { AcceptancePolicy, EvidenceScore, Signals } from './rank.ts'

export type ModalityPolicy = {
  acceptance: AcceptancePolicy
  manualTextMinimum: number
  combinedTextConflictGap: number
}

export function rankByModality<T>(lost: Signals, candidates: { item: T; signals: Signals }[]) {
  // Text and photo queries use only their input modality. Combined retrieval is
  // photo-led, with text as a weaker relevance signal and a separate acceptance veto.
  return retrieve(lost, candidates, .2)
}

export function manualTextCandidates<T extends EvidenceScore>(ranked: T[], policy: ModalityPolicy) {
  return ranked.filter((item) => item.mode === 'text-to-image' && item.score >= policy.manualTextMinimum).slice(0, 3)
}

// This also supports shadow text scoring for evaluation. The worker routes text
// only to manual review, where a plausible candidate makes no identity claim.
export function assessByModality<T extends EvidenceScore>(ranked: T[], policy: ModalityPolicy) {
  const [first] = ranked
  if (first?.mode === 'combined') {
    if (first.hueConflict || first.reportedHueConflict || first.itemTypeConflict) {
      return { accepted: null, reason: 'attribute_conflict' }
    }
    if (ranked.slice(1).some((other) => (other.textual ?? -1) - (first.textual ?? -1) > policy.combinedTextConflictGap)) {
      return { accepted: null, reason: 'modal_conflict' }
    }
  }
  if (first?.mode === 'image-to-image' && first.itemTypeConflict) {
    return { accepted: null, reason: 'attribute_conflict' }
  }
  return decide(ranked, policy.acceptance)
}
