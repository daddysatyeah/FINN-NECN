export type ReportKind = 'lost' | 'found'
export type PublicationState = 'pending_review' | 'published' | 'held' | 'rejected' | 'withdrawn'

export const reportLimits = { name: 120, description: 1200, location: 200, custody: 200, privateDetail: 1200 } as const
export const foundPhotoLimit = 6
export const reportSlugPattern = /^[A-Za-z0-9_-]{8,80}$/

export type ReportInput = {
  kind: ReportKind
  name: string
  description: string
  location: string
  custody: string
  privateDetail: string
  photoConsent?: true
  linkedComplaint?: string
  tagCode?: string
  challengePrompt?: string
}

export function publicSubmissionFields(input: ReportInput) {
  return {
    name: input.name.trim(),
    description: input.description.trim(),
    location: input.location.trim(),
    custody: input.kind === 'found' ? input.custody.trim() : '',
  }
}

export type ReportReceipt = {
  kind: ReportKind
  publicationState: PublicationState
  createdAt: string
  publicSlug?: string
  linkedComplaint?: string
}

export type PosterDetails = {
  name: string | null
  description: string | null
  location: string | null
  photoPath: string | null
  publicUrl: string
}

export type PosterFormat = 'story' | 'post'
export const posterSize = { story: { width: 1080, height: 1920 }, post: { width: 1080, height: 1350 } } as const
