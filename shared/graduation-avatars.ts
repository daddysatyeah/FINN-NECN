export const graduationAvatars = [
  { id: 'graduate-female', label: 'Female' },
  { id: 'graduate-male', label: 'Male' },
] as const

export type GraduationAvatar = typeof graduationAvatars[number]['id']

export function isGraduationAvatar(value: unknown): value is GraduationAvatar {
  return graduationAvatars.some(({ id }) => id === value)
}

export function graduationArtwork(avatar: GraduationAvatar) {
  return `/avatar-art/${avatar}.png`
}
