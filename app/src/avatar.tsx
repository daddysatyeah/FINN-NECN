import { useEffect, useState } from 'react'
import { graduationArtwork, isGraduationAvatar } from '../../shared/graduation-avatars'
import type { GraduationAvatar } from '../../shared/graduation-avatars'
import { Icon } from './Icon'
import './avatar.css'

export function Avatar({ variant, placement = 'profile' }: {
  variant?: GraduationAvatar | null
  placement?: 'profile' | 'award' | 'navigation' | 'plaque'
}) {
  const [failed, setFailed] = useState<string | null>(null)
  useEffect(() => setFailed(null), [variant])
  const showArtwork = isGraduationAvatar(variant) && variant !== failed
  return <span className={`campus-avatar campus-avatar-${placement}`} aria-hidden="true">
    {showArtwork ? <img src={graduationArtwork(variant)} alt="" width="160" height="160"
      loading={placement === 'navigation' || placement === 'plaque' ? 'eager' : 'lazy'} decoding="async"
      onLoad={() => setFailed(null)} onError={() => setFailed(variant)} />
      : <Icon name={placement === 'plaque' ? 'star' : 'profile'} />}
  </span>
}
