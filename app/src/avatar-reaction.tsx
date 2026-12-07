import { useState } from 'react'
import { graduationArtwork, isGraduationAvatar } from '../../shared/graduation-avatars'
import type { GraduationAvatar } from '../../shared/graduation-avatars'
import type { ProfileAvatar } from '../../shared/phase-06'
import { useRead } from './use-read'
import './avatar-reaction.css'

export function AvatarReaction() {
  const result = useRead<ProfileAvatar>('/api/me/profile/avatar')
  const variant = result.kind === 'available' ? result.value.avatar : null
  return isGraduationAvatar(variant) ? <ReactionImage key={variant} variant={variant} /> : null
}

function ReactionImage({ variant }: { variant: GraduationAvatar }) {
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return <span className="receipt-avatar" aria-hidden="true">
    <img src={graduationArtwork(variant)} alt="" width="160" height="160" decoding="async"
      className={ready ? 'receipt-avatar-ready' : undefined}
      onError={() => setFailed(true)} onLoad={() => setReady(true)} />
  </span>
}
