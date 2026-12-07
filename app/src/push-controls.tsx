import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { PushPreferences, PushState } from '../../shared/phase-06'
import { useRead } from './phase-02'
import { isAppleMobile, isStandalone, registerFinnWorker } from './pwa'

function keyBytes(value: string) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4)),
    (char) => char.charCodeAt(0))
}

function canSubscribe() {
  return window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

async function pushRegistration() {
  const registered = await registerFinnWorker()
  if (registered.active) return registered
  return new Promise<ServiceWorkerRegistration>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error('Service worker unavailable')), 10_000)
    void navigator.serviceWorker.ready.then((registration) => {
      window.clearTimeout(timeout)
      resolve(registration)
    })
  })
}

function BrowserAlerts({ state }: { state: PushState }) {
  const [registration, setRegistration] = useState(state.registered)
  const [campus, setCampus] = useState(state.registered?.campus ?? true)
  const [privateUpdates, setPrivate] = useState(state.member && (state.registered?.private ?? false))
  const [permission, setPermission] = useState<NotificationPermission | null>(() => 'Notification' in window ? Notification.permission : null)
  const [browserSubscribed, setBrowserSubscribed] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const apple = isAppleMobile()
  const installed = isStandalone()
  const supported = canSubscribe()

  useEffect(() => {
    let active = true
    async function check() {
      if ('Notification' in window) setPermission(Notification.permission)
      if (!supported) return
      try {
        const worker = await navigator.serviceWorker.getRegistration('/')
        const subscription = await worker?.pushManager.getSubscription()
        if (active) setBrowserSubscribed(!!subscription)
      } catch { if (active) setBrowserSubscribed(false) }
    }
    void check()
    window.addEventListener('focus', check)
    return () => { active = false; window.removeEventListener('focus', check) }
  }, [supported])

  async function enable() {
    if (busy || !state.publicKey || !supported || (apple && !installed) || (!campus && !privateUpdates)) return
    setBusy(true)
    setMessage('')
    try {
      const grant = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
      setPermission(grant)
      if (grant !== 'granted') return
      const worker = await pushRegistration()
      let sub = await worker.pushManager.getSubscription()
      // A missing server registration can mean the provider expired a remembered endpoint.
      if (sub && !registration) {
        await sub.unsubscribe()
        sub = null
      }
      if (!sub) sub = await worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(state.publicKey) })
      setBrowserSubscribed(true)
      const response = await fetch('/api/push/device', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...sub.toJSON(), expirationTime: sub.expirationTime, campus, private: privateUpdates }),
      })
      if (!response.ok) throw new Error()
      const data: { registered: PushPreferences | null } = await response.json()
      if (!data.registered) throw new Error()
      setRegistration(data.registered)
      setMessage('Browser alert preferences saved.')
    } catch {
      setMessage('Browser alerts couldn’t be enabled. You can still read notifications here.')
    } finally { setBusy(false) }
  }

  async function disable() {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/push/device', { method: 'DELETE' })
      if (!response.ok) throw new Error()
      setRegistration(null)
      if (supported) {
        const worker = await navigator.serviceWorker.getRegistration('/')
        const subscription = await worker?.pushManager.getSubscription()
        await subscription?.unsubscribe()
      }
      setBrowserSubscribed(false)
      setMessage('Browser alerts are off for this browser.')
    } catch {
      setMessage('Browser settings couldn’t be fully updated. Try again.')
    } finally { setBusy(false) }
  }

  const enabled = !!registration && (registration.campus || registration.privateConnected) &&
    permission === 'granted' && browserSubscribed === true
  return <section className="campus-alerts" id="browser-alerts">
    <h2>Campus alerts</h2>
    <p>{apple && !installed ? 'On iOS or iPadOS 16.4 or later, add FINN to your Home Screen and open it there to enable alerts.'
      : permission === 'denied' ? 'Notifications are blocked. You can change FINN’s permission in your browser or device settings.'
        : !supported ? 'Browser alerts aren’t supported here.' : !state.publicKey ? 'Browser alerts aren’t configured here.'
          : enabled ? 'Browser notifications are on for this browser.' : 'Browser notifications are off.'}</p>
    {supported && state.publicKey && permission !== 'denied' && (!apple || installed) && <>
      <label><input type="checkbox" checked={campus} onChange={(event) => setCampus(event.target.checked)} /> New campus lost alerts</label>
      {state.member ? <label><input type="checkbox" checked={privateUpdates}
        onChange={(event) => setPrivate(event.target.checked)} /> Private updates while signed in</label>
        : <p><Link to="/profile?next=/notifications">Sign in for private updates</Link></p>}
      {registration?.private && !registration.privateConnected && <p>Reconnect private updates to your current sign-in.</p>}
      <button type="button" className="account-button" onClick={enable} disabled={busy || (!campus && !privateUpdates)}>
        {enabled ? 'Save alert preferences' : 'Enable alerts'}
      </button>
    </>}
    {(registration || browserSubscribed) && <button type="button" className="account-signout"
      onClick={disable} disabled={busy}>Turn off browser alerts</button>}
    {message && <p role="status">{message}</p>}
  </section>
}

export function PushControls() {
  const push = useRead<PushState>('/api/push/device')
  if (push.kind === 'loading') return <p role="status">Loading browser preferences…</p>
  if (push.kind === 'unavailable') return <p>Browser preferences are unavailable.</p>
  return <BrowserAlerts state={push.value} />
}
