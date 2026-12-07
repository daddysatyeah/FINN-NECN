import type { AcceptancePolicy, MatchPolicy } from './rank.ts'
import type { ModalityPolicy } from './modality.ts'
import type { MatchMode } from '../../shared/phase-04.ts'

// Fixed before the held-out run. Re-calibrate only on a separate tuning set.
export const legacyMatchPolicy: MatchPolicy = {
  'text-to-image': { minimum: .023302, gap: .03 },
  'image-to-image': { minimum: .739288, gap: .06 },
  combined: { minimum: .533544, gap: .012 },
}

// Frozen after the 40-query ALOI calibration run and before independent inference.
export const matchPolicy: AcceptancePolicy = {
  'text-to-image': { minimum: .06, gap: .021 },
  'image-to-image': { minimum: .77, gap: .06, inliers: 5, coverage: .16 },
  combined: { minimum: .56, gap: .06, visual: .72, textual: .065, inliers: 5, coverage: .16 },
}

export const modalityPolicyVersion = 'phase-04.2-v1'
// Frozen from the reused calibration split before any Phase 04.2 held-out inference.
export const modalityPolicy: ModalityPolicy = {
  acceptance: {
    'text-to-image': matchPolicy['text-to-image'],
    'image-to-image': { minimum: .77, gap: .06, inliers: 6, coverage: .16 },
    combined: { minimum: .55, gap: .06, visual: .77, textual: .06, inliers: 6, coverage: .16 },
  },
  manualTextMinimum: .055,
  combinedTextConflictGap: .04,
}

// A mode needs its own evidence gate and release approval before this switch changes.
const verifiedPhotoModes: Readonly<Record<Exclude<MatchMode, 'text-to-image'>, boolean>> = {
  'image-to-image': false,
  combined: false,
}
export function automaticPhotoMatching(mode: MatchMode) {
  return mode !== 'text-to-image' && verifiedPhotoModes[mode]
}

// Phase 09 observed zero false accepts in ten absent photo-only queries, but
// missed three of ten present items. A locally corroborated photo-only result
// may be reviewed by its owner without enabling alerts or public photo search.
export function ownerPhotoReview(mode: MatchMode) {
  return mode === 'image-to-image'
}
