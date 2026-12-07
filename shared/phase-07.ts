export type ReviewReason = 'private_detail' | 'possible_duplicate' | 'possible_spam' | 'possible_abuse' |
  'unclear_photo' | 'photo_review' | 'confirmed_solicitation'
export type ReportHold = Exclude<ReviewReason, 'confirmed_solicitation'>
export type VisionState = 'not_requested' | 'queued' | 'working' | 'unavailable' | 'possible_screenshot' | 'no_cue'
export type ConcernReason = 'spam' | 'irrelevant' | 'abusive' | 'privacy'

export const reviewExplanations: Record<ReviewReason, string> = {
  private_detail: 'The public fields may contain private or identifying information.',
  possible_duplicate: 'This resembles another recent report from your account.',
  possible_spam: 'The report may contain promotional content unrelated to the item.',
  possible_abuse: 'The text may include abusive content and needs review.',
  unclear_photo: 'At least one image contains too little visible detail to identify an item.',
  photo_review: 'The photo needs a publication check.',
  confirmed_solicitation: 'The submission consisted of an unrelated commercial solicitation.',
}

export const resubmissionGuidance: Record<ReportHold, string> = {
  private_detail: 'Remove names, IDs, addresses and contact information from the public fields.',
  possible_duplicate: 'Check My Reports for the original. Withdraw it before submitting a correction.',
  possible_spam: 'Remove promotions and links. Describe only the item.',
  possible_abuse: 'Use neutral wording to describe the item and location.',
  unclear_photo: 'Retake the photo in good light with the whole item in focus.',
  photo_review: 'Use photos of the item only. Keep people, documents, screens and private details out of every photo.',
}

export type ModerationStatus = {
  restrictedUntil: string | null
  cases: {
    id: string; name: string | null; at: string; reason: ReviewReason; vision: VisionState
    state: 'held' | 'confirmed' | 'published' | 'rejected' | 'withdrawn'
    action: 'warning' | '24_hours' | '7_days' | null; until: string | null; appealAt: string | null
    appealWithdrawnAt: string | null; reportId: string | null; kind: 'lost' | 'found' | null; photoConsentAt: string | null
    appealState?: 'pending' | 'needs_evidence' | 'reopened' | null
    appealNote?: string | null
    photoReviewNote?: string | null
  }[]
  concerns: { id: string; reason: ConcernReason; at: string }[]
}

export type SupportStatus = {
  reports: { kind: 'lost' | 'found'; name: string | null; at: string; state: string; slug: string | null }[]
}
