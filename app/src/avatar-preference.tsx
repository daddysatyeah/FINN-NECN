import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { GraduationAvatar } from '../../shared/graduation-avatars'
import type { ProfileAvatar } from '../../shared/phase-06'
import { useSessionRenewal } from './session-renewal'
import { useRead } from './use-read'

const AvatarPreference = createContext<{
  selection: GraduationAvatar | null
  revision: number
  refreshAfterSave: () => void
} | null>(null)

export function AvatarPreferenceProvider({ children }: { children: ReactNode }) {
  const [revision, setRevision] = useState(0)
  const channel = useRef<BroadcastChannel>(null)
  const identity = useRead<ProfileAvatar>('/api/me/profile/avatar', revision, true)
  const profile = identity.kind === 'available' ? identity.value : null
  useSessionRenewal(profile?.renewAt)

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return
    const updates = new BroadcastChannel('finn-avatar-preference')
    channel.current = updates
    updates.onmessage = ({ data }) => {
      if (data === 'saved') setRevision((current) => current + 1)
    }
    return () => {
      channel.current = null
      updates.close()
    }
  }, [])

  const refreshAfterSave = useCallback(() => {
    setRevision((current) => current + 1)
    // Other tabs re-read their own authorized data. The notification carries no profile information.
    channel.current?.postMessage('saved')
  }, [])

  return <AvatarPreference value={{ selection: profile?.avatar ?? null, revision, refreshAfterSave }}>
    {children}
  </AvatarPreference>
}

export function useAvatarPreference() {
  const preference = useContext(AvatarPreference)
  if (!preference) throw new Error('Avatar preferences require the FINN app shell.')
  return preference
}
