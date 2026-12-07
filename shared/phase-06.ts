import type { GraduationAvatar } from './graduation-avatars.ts'

export const avatarOptions = {
  skin: ['light', 'warm', 'brown', 'deep'],
  hair: ['short', 'swept', 'curly', 'none'],
  glasses: ['none', 'round', 'square'],
  outfit: ['tee', 'collar', 'hoodie'],
  background: ['stone', 'sand', 'sage', 'lavender'],
} as const

export type AvatarConfig = { [K in keyof typeof avatarOptions]: typeof avatarOptions[K][number] }
export type SavedAvatar = AvatarConfig & { graduate?: GraduationAvatar }
export type ProfileAvatar = { avatar: GraduationAvatar | null; renewAt?: number }
export const defaultAvatar: AvatarConfig = { skin: 'warm', hair: 'short', glasses: 'none', outfit: 'tee', background: 'stone' }
export type ProfileDisplay = { avatar: SavedAvatar | null; shareHero: boolean; shareName: boolean }
export type ProfileOverview = ProfileDisplay & { lost: number; found: number; recovered: number }
export type ActivitySection = 'lost' | 'found' | 'claims' | 'history'
export type ActivityPage = {
  items: { id: string; name: string | null; at: string; slug: string | null; status: string; role: string }[]
  more: boolean
}
export type Hero = { name: string; avatar: SavedAvatar; recognizedAt: string; expiresAt: string }

export const noticeTitles = {
  lost: 'New lost complaint',
  claim: 'New ownership claim',
  handover: 'Handover pending',
  dispute: 'Ownership dispute',
  claim_closed: 'Claim closed after another handover',
  claim_withdrawn: 'Claim withdrawn',
  custody_suggested: 'New custody suggestion',
  custody_updated: 'Custody updated',
  custody_dismissed: 'Custody suggestion dismissed',
  recovered: 'Return confirmed',
  tag_found: 'An item with your FINN Tag was reported',
  match: 'Possible match',
} as const
export type NoticeKind = keyof typeof noticeTitles
export type NoticeFilter = 'all' | 'match' | 'lost'
export type NoticePage = { items: { id: string; kind: NoticeKind; at: string; slug: string | null; read: boolean }[]; more: boolean }
export type PushPreferences = { campus: boolean; private: boolean; privateConnected: boolean }
export type PushState = { publicKey: string | null; registered: PushPreferences | null; member: boolean }
