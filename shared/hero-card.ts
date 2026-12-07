import type { GraduationAvatar } from './graduation-avatars.ts'

export const heroFormats = { story: 1920, portrait: 1350, square: 1080 } as const
export type HeroFormat = keyof typeof heroFormats
export type QrEdition = 'mono' | 'blue'
export const heroQrSize = 300
export const heroVerificationPattern = /^[A-Za-z0-9_-]{32}$/

export function heroCardLayout(format: HeroFormat) {
  const height = heroFormats[format]
  const cover = { square: 446, portrait: 603, story: 947 }[format]
  const details = height - 427
  const medallionSize = { square: 304, portrait: 416, story: 516 }[format]
  return {
    width: 1080, height, cover, details, footer: height - 322,
    title: cover + Math.max(55, Math.round((details - cover - 156) / 2)),
    medallionSize, medallionTop: Math.round((cover - medallionSize + 62) / 2),
  }
}

export type HeroCard = {
  slug: string
  name: string | null
  item: string | null
  recoveredAt: string
  expiresAt: string
  avatar: GraduationAvatar | null
  verification: string | null
}

export type HeroVerification = {
  recoveredOn: string
  expiresAt: string
}

export function heroDate(value: string) {
  return new Intl.DateTimeFormat('en-IN', {
    dateStyle: 'long', timeZone: 'Asia/Kolkata',
  }).format(new Date(value.length === 10 ? value + 'T00:00:00+05:30' : value))
}
