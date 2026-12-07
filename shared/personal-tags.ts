export const tagCodePattern = /^[A-Za-z0-9_-]{24}$/
export const tagLabelLimit = 80
export const tagArt = { width: 1440, height: 720, qr: 576 } as const
export const compactTagArt = { width: 1152, height: 1152, qr: 1056 } as const
export const tagManagerPath = '/finn-tags'
export const tagManagerApi = '/api/me/tags'
export const tagFinderApi = '/api/public/tags/'
export const tagFinderPath = '/tag/'

export type PersonalTag = { id: string; label: string; createdAt: string; revokedAt: string | null }
export type TagPage = { items: PersonalTag[]; more: boolean; localPreview: boolean }
export type TaggedReportAccess = 'eligible' | 'unavailable' | 'duplicate' | 'busy'
export type TagArtStyle = 'auto' | 'standard' | 'compact'
