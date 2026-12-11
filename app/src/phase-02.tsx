import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import type { Profile, SessionState } from '../../shared/phase-02'
import type { GraduationAvatar } from '../../shared/graduation-avatars'
import type { ProfileOverview } from '../../shared/phase-06'
import { AvatarChoices } from './avatar-choices'
import { useAvatarPreference } from './avatar-preference'
import { Icon } from './Icon'
import { useRead } from './use-read'
import './phase-02.css'

export { useRead } from './use-read'

type TurnstileApi = {
  render(node: HTMLElement, options: {
    sitekey: string
    action: 'profile' | 'report' | 'claim' | 'custody'
    appearance: 'interaction-only'
    size: 'compact' | 'normal'
    callback: (token: string) => void
    'expired-callback': () => void
    'timeout-callback': () => void
    'error-callback': (code?: string) => boolean
    'refresh-expired': 'auto'
    'refresh-timeout': 'auto'
  }): string
  remove(id: string): void
}

declare global {
  interface Window { turnstile?: TurnstileApi }
}

let widgetScript: Promise<TurnstileApi> | undefined
const widgetConfigurationErrors = new Set(['110100', '110110', '110200', '400020', '400021', '400070'])
function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (!widgetScript) {
    widgetScript = new Promise<TurnstileApi>((resolve, reject) => {
      const element = document.createElement('script')
      const fail = () => { element.remove(); reject(new Error('Could not load verification.')) }
      const timeout = window.setTimeout(fail, 12_000)
      element.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      element.async = true
      element.onload = () => {
        window.clearTimeout(timeout)
        if (window.turnstile) resolve(window.turnstile)
        else fail()
      }
      element.onerror = () => { window.clearTimeout(timeout); fail() }
      document.head.append(element)
    }).catch((error: unknown) => {
      widgetScript = undefined
      throw error
    })
  }
  return widgetScript
}

export function TurnstileChallenge({ siteKey, action, onToken }: {
  siteKey: string
  action: 'profile' | 'report' | 'claim' | 'custody'
  onToken: (token: string | null) => void
}) {
  const target = useRef<HTMLDivElement>(null)
  const [failure, setFailure] = useState<'retry' | 'configuration' | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    let remove: (() => void) | undefined
    function invalidate(reason: 'retry' | 'configuration' | null) {
      if (!active) return
      onToken(null)
      setFailure(reason)
    }
    void loadTurnstile().then((widget) => {
      if (!active || !target.current) return
      const id = widget.render(target.current, {
        sitekey: siteKey, action,
        appearance: 'interaction-only',
        size: window.matchMedia('(max-width: 360px)').matches ? 'compact' : 'normal',
        callback: (token) => { if (active) { setFailure(null); onToken(token) } },
        'refresh-expired': 'auto',
        'refresh-timeout': 'auto',
        'expired-callback': () => invalidate(null),
        'timeout-callback': () => invalidate('retry'),
        'error-callback': (code) => {
          invalidate(widgetConfigurationErrors.has(String(code)) ? 'configuration' : 'retry')
          return true
        },
      })
      remove = () => widget.remove(id)
    }).catch(() => invalidate('retry'))
    return () => { active = false; remove?.() }
  }, [siteKey, action, onToken, attempt])
  return <><div ref={target} className="account-challenge" />
    {failure === 'configuration' && <p role="status">Verification is unavailable on this site.</p>}
    {failure === 'retry' && <div>
    <p role="status">Verification needs to be restarted.</p>
    <button className="account-signout" type="button" onClick={() => {
      setFailure(null)
      onToken(null)
      setAttempt((previous) => previous + 1)
    }}>Retry verification</button>
  </div>}</>
}

function MemberProfile({ session, onSaved }: { session: Extract<SessionState, { kind: 'member' }>; onSaved?: (profile: Profile) => void }) {
  const navigate = useNavigate()
  const { selection, refreshAfterSave } = useAvatarPreference()
  const [avatar, setAvatar] = useState<GraduationAvatar | undefined>(undefined)
  const [token, setToken] = useState<string | null>(null)
  const [challengeVersion, setChallengeVersion] = useState(0)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !token) return
    const input = new FormData(event.currentTarget)
    let profileConfirmed = false
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/me/profile', {
        method: 'PUT',
        signal: AbortSignal.timeout(30_000),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: input.get('fullName'), rollNumber: input.get('rollNumber'), challengeToken: token }),
      })
      if (!response.ok) {
        const error = await response.json()
        if (response.status === 401) setMessage('Your session expired. Reload to sign in again.')
        else if (error.error === 'challenge_invalid') setMessage('Complete verification again.')
        else if (error.error === 'invalid_profile') setMessage('Check your full name and roll number.')
        else if (response.status === 429) setMessage('Too many attempts. Try again later.')
        else setMessage('Your profile could not be saved. Try again.')
        return
      }
      const saved: Profile = await response.json()
      if (saved.campusVerified !== false || typeof saved.fullName !== 'string' || typeof saved.rollNumber !== 'string') {
        throw new Error()
      }
      profileConfirmed = true
      if (avatar !== undefined && avatar !== selection) {
        // Keep the account's existing public-sharing consent unchanged.
        const overview = await fetch('/api/me/profile/overview', { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
        if (!overview.ok) throw new Error()
        const preferences: ProfileOverview = await overview.json()
        if (typeof preferences.shareHero !== 'boolean' || typeof preferences.shareName !== 'boolean') throw new Error()
        const result = await fetch('/api/me/profile/avatar', {
          method: 'PUT', signal: AbortSignal.timeout(12_000), headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ selection: avatar, shareHero: preferences.shareHero, shareName: preferences.shareName }),
        })
        if (result.status !== 204) {
          setMessage('Profile saved. Your avatar couldn’t be saved. Try again.')
          return
        }
        refreshAfterSave()
      }
      if (session.nextPath !== '/profile') navigate(session.nextPath)
      else {
        setMessage('Profile saved.')
        onSaved?.(saved)
      }
    } catch {
      setMessage(profileConfirmed ? 'Profile saved. Avatar save was not confirmed. Try again.' : 'Your profile could not be saved. Try again.')
    } finally {
      setToken(null)
      setChallengeVersion((value) => value + 1)
      setBusy(false)
    }
  }

  async function signOut() {
    if (busy) return
    setBusy(true)
    try {
      const response = await fetch('/api/auth/logout', { method: 'POST', signal: AbortSignal.timeout(12_000) })
      if (!response.ok) throw new Error()
      window.location.assign('/profile')
    } catch {
      setMessage('Sign-out failed. Try again.')
      setBusy(false)
    }
  }

  return (
    <form className="account-form" onSubmit={save}>
      <p>Campus details are self-declared.</p>
      <label>Full name<input name="fullName" autoComplete="name" required maxLength={100}
        defaultValue={session.profile?.fullName} /></label>
      <label>College roll number<input name="rollNumber" required maxLength={40}
        defaultValue={session.profile?.rollNumber} /></label>
      <AvatarChoices selection={avatar ?? selection} onChange={setAvatar} disabled={busy} />
      <TurnstileChallenge key={challengeVersion} action="profile" siteKey={session.turnstileSiteKey} onToken={setToken} />
      <button type="submit" className="account-button" disabled={!token || busy}>Save profile</button>
      <button type="button" className="account-signout" disabled={busy} onClick={signOut}>Sign out</button>
      {message && <p role="status">{message}</p>}
    </form>
  )
}

export function ProfileAccess({ unavailable, dashboard, guestLinks }: {
  unavailable: string; dashboard?: (profile: Profile) => ReactNode; guestLinks?: ReactNode
}) {
  const result = useRead<SessionState>('/api/session')
  const [params] = useSearchParams()
  const [starting, setStarting] = useState(false)
  const [startError, setStartError] = useState(false)
  const [savedProfile, setSavedProfile] = useState<Profile | null>(null)

  async function signIn() {
    if (starting) return
    setStarting(true)
    setStartError(false)
    try {
      const next = new URLSearchParams({ next: params.get('next') ?? '/profile' })
      const response = await fetch(`/api/auth/google?${next}`, { method: 'POST', signal: AbortSignal.timeout(12_000) })
      if (!response.ok) throw new Error()
      const result: { url: string } = await response.json()
      const target = new URL(result.url)
      if (target.protocol !== 'https:' || !/^[a-z0-9]+\.supabase\.co$/.test(target.hostname) ||
        target.pathname !== '/auth/v1/authorize') throw new Error()
      window.location.assign(target.href)
    } catch {
      setStartError(true)
      setStarting(false)
    }
  }

  if (result.kind === 'loading') return <p role="status">Loading profile…</p>
  if (result.kind === 'unavailable') return <p>{unavailable}</p>
  if (result.value.kind === 'member') {
    const details = savedProfile ?? result.value.profile
    if (dashboard && details) return <>{savedProfile && <p role="status">Profile saved.</p>}{dashboard(details)}</>
    return <MemberProfile session={result.value} onSaved={dashboard ? setSavedProfile : undefined} />
  }
  return (
    <>
      {guestLinks && <span className="guest-profile-icon" aria-hidden="true"><Icon name="profile" /></span>}
      {(startError || params.get('auth') === 'failed') && <p role="status">Sign-in didn’t finish. Try again.</p>}
      <button type="button" className="account-button" disabled={starting} onClick={signIn}>Continue with Google</button>
      {guestLinks}
    </>
  )
}
