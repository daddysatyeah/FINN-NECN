export type GalleryItem = {
  slug: string
  name: string
  custody: string
  recoveryState: 'open' | 'reserved'
  createdAt: string
  photoOrdinal: number | null
}
export type GalleryPage = { items: GalleryItem[]; total: number; nextCursor: string | null; cursorValid: boolean }
export type Journey = {
  photos: number[]
  events: { type: 'initial_custody' | 'custody_reviewed' | 'recovered'; location: string | null; at: string }[]
}
export type ClaimStatus = 'pending' | 'handover_pending' | 'disputed' | 'returned' | 'closed' | 'withdrawn'
export type RecoveryClaim = {
  id: string
  status: ClaimStatus
  version: number
  createdAt: string
  detail: string | null
  hasPhoto: boolean
  finderConfirmed: boolean
  claimantConfirmed: boolean
  requiresCode?: boolean
  challengeResponse?: string | null
  timeline?: { event: string; at: string; version: number }[]
}
export type CustodySuggestion = {
  id: string
  location: string
  note: string
  status: 'pending' | 'accepted' | 'dismissed'
  stale: boolean
  createdAt: string
}
export type RecoveryPanel = {
  role: 'finder' | 'student'
  canWrite: boolean
  disputed: boolean
  claims: RecoveryClaim[]
  suggestions: CustodySuggestion[]
  losses: { slug: string; name: string | null }[]
  challengePrompt?: string | null
  expectedAnswer?: string | null
}

export type CampusImpact = { recovered: number; heroes: number | null; medianHours: number | null }

export function recoveryDurationLabel(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  if (minutes < 1) return 'Less than a minute'
  const days = Math.floor(minutes / 1440)
  if (days) return `${days} ${days === 1 ? 'day' : 'days'} ${Math.floor(minutes % 1440 / 60)} hr`
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours} hr ${minutes % 60} min` : `${minutes} min`
}
