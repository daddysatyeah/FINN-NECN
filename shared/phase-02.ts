export const IMAGE_MAX_BYTES = 5_000_000

export type Profile = {
  fullName: string
  rollNumber: string
  campusVerified: false
}

export type SessionState =
  | { kind: 'guest' }
  | { kind: 'member'; profile: Profile | null; turnstileSiteKey: string; nextPath: string; draftScope: string }

export type PublicReport = {
  slug: string
  kind: 'lost' | 'found'
  name: string | null
  description: string | null
  location: string | null
  custody: string | null
  recoveryState: 'open' | 'reserved' | 'recovered' | 'closed'
  createdAt: string
  recoverySeconds?: number
}

export type PublicFoundPage = {
  items: PublicReport[]
  nextCursor: string | null
}
