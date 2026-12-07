export const reviewActions = {
  photo: ['approve', 'reject'],
  appeal: ['request_evidence', 'reopen_photo'],
  dispute: ['keep_pending', 'resume_verification'],
} as const

export type ReviewKind = keyof typeof reviewActions
export type ReviewDecision = typeof reviewActions[ReviewKind][number]
export type ReviewSummary = { id: string; kind: ReviewKind; title: string; version: number; at: string }
export type ReviewCase = ReviewSummary & {
  facts: { label: string; text: string }[]
  photos: number[]
  actions: ReviewDecision[]
}

export function isReviewKind(value: string): value is ReviewKind {
  return Object.hasOwn(reviewActions, value)
}
