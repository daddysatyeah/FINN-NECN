import { useEffect, useState, useSyncExternalStore } from 'react'
import { campusInviteApi, campusInviteText, campusInviteTitle } from '../../shared/campus-invite'
import type { CampusInvite } from '../../shared/campus-invite'
import type { QrEdition } from '../../shared/hero-card'
import { installSnapshot, isAppleMobile, isStandalone, registerFinnWorker, requestInstall, subscribeInstall } from './pwa'
import { useRead } from './use-read'
import { useDynamicFeedback } from './dynamic-feedback'
import { QrDownloads } from './qr-downloads'
import './install-share.css'

function InstallPanel() {
  const install = useSyncExternalStore(subscribeInstall, installSnapshot)
  const [standalone, setStandalone] = useState(isStandalone)
  const [message, setMessage] = useState('')
  const [waiting, setWaiting] = useState(false)

  useEffect(() => {
    const display = window.matchMedia('(display-mode: standalone)')
    const sync = () => setStandalone(isStandalone())
    display.addEventListener('change', sync)
    window.addEventListener('pageshow', sync)
    return () => {
      display.removeEventListener('change', sync)
      window.removeEventListener('pageshow', sync)
    }
  }, [])

  useEffect(() => {
    if (!window.isSecureContext || !('serviceWorker' in navigator) || !import.meta.env.PROD) return
    let active = true
    let stop: (() => void) | undefined
    void registerFinnWorker().then((worker) => {
      if (!active) return
      let installing: ServiceWorker | null
      const sync = () => setWaiting(!!worker.waiting)
      const watch = () => {
        installing?.removeEventListener('statechange', sync)
        installing = worker.installing
        installing?.addEventListener('statechange', sync)
        sync()
      }
      worker.addEventListener('updatefound', watch)
      watch()
      stop = () => {
        worker.removeEventListener('updatefound', watch)
        installing?.removeEventListener('statechange', sync)
      }
    }).catch(() => undefined)
    return () => { active = false; stop?.() }
  }, [])

  async function installFinn() {
    setMessage('')
    try {
      const result = await requestInstall()
      if (result === 'dismissed') setMessage('Installation dismissed. You can keep using FINN here.')
      if (result === 'accepted') setMessage('Installation accepted. Open FINN from your app icon when it appears.')
    } catch { setMessage('The install prompt could not open. Check your browser’s menu.') }
  }

  return <section aria-labelledby="install-finn-title">
    <h2 id="install-finn-title">Install FINN</h2>
    {standalone ? <p>FINN is open as an installed app.</p>
      : install.installed ? <p>FINN was installed. Look for it in your apps.</p>
        : install.prompt ? <button type="button" className="share-control" onClick={() => void installFinn()}>Install app</button>
          : isAppleMobile() ? <p>Open FINN in Safari. Tap Share, then Add to Home Screen. If you see Open as Web App, turn it on and tap Add.</p>
            : <p>If your browser offers installation, look for Install in its menu. You can keep using FINN in this tab.</p>}
    {message && <p role="status">{message}</p>}
    {waiting && <p role="status">An update is ready. When you’re finished, close all FINN tabs and app windows, then reopen FINN.</p>}
  </section>
}

function Invitation({ invite }: { invite: Extract<CampusInvite, { url: string }> }) {
  const feedback = useDynamicFeedback()
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const isPublic = invite.kind === 'public'
  const shareData = { title: campusInviteTitle, text: campusInviteText, url: invite.url }
  const nativeShare = isPublic && typeof navigator.share === 'function' && navigator.canShare?.(shareData) !== false

  async function share() {
    setStatus('')
    setBusy(true)
    try {
      await navigator.share(shareData)
      setStatus('Share action completed.')
      feedback('shared')
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setStatus('Sharing is unavailable. You can copy the link.')
    } finally { setBusy(false) }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.url)
      setStatus('Invite link copied.')
      feedback('copied')
    } catch { setStatus('Couldn’t copy the link. Select and copy it from the preview.') }
  }

  return <>
    <section aria-labelledby="invite-finn-title">
      <h2 id="invite-finn-title">Invite friends</h2>
      {!isPublic && <p>Local preview. Public invitations require an approved HTTPS deployment.</p>}
      <div className="invite-preview">
        <img src="/icons/finn-192.png" width="38" height="38" alt="" decoding="async" />
        <div><strong>{campusInviteTitle}</strong><p>{campusInviteText}</p></div>
        {isPublic && <input aria-label="Invite link" readOnly value={invite.url} onFocus={(event) => event.currentTarget.select()} />}
      </div>
      {isPublic && <div className="share-actions">
        {nativeShare && <button type="button" className="share-control" disabled={busy} onClick={() => void share()}>Share link</button>}
        <button type="button" className="share-control" onClick={() => void copy()}>Copy link</button>
      </div>}
      {status && <p role="status">{status}</p>}
    </section>
    <CampusQr local={!isPublic} />
  </>
}

function CampusQr({ local }: { local: boolean }) {
  const [edition, setEdition] = useState<QrEdition>('mono')
  const [failed, setFailed] = useState(false)
  const source = campusInviteApi + '/qr?edition=' + edition
  return <section aria-labelledby="campus-qr-title">
    <h2 id="campus-qr-title">Campus QR</h2>
    <p>{local ? 'Local-only QR. It opens FINN on this computer.' : 'Scan to open FINN’s homepage.'}</p>
    <fieldset className="share-editions">
      <legend>QR edition</legend>
      <label><input type="radio" name="campus-edition" checked={edition === 'mono'} onChange={() => { setEdition('mono'); setFailed(false) }} /> Monochrome</label>
      <label><input type="radio" name="campus-edition" checked={edition === 'blue'} onChange={() => { setEdition('blue'); setFailed(false) }} /> Electric Blue</label>
    </fieldset>
    {failed ? <p role="status">The QR preview couldn’t load.</p>
      : <img className="campus-invite-qr" src={source} width="196" height="196" alt={local ? 'Campus QR for the local FINN preview' : 'Campus QR for the FINN homepage'} onError={() => setFailed(true)} />}
    <QrDownloads key={source} source={source} filename={`FINN-campus-${edition}`} actionsClass="share-actions" controlClass="share-control" />
  </section>
}

export function InstallSharePage() {
  const result = useRead<CampusInvite>(campusInviteApi)
  return <div className="install-share">
    <InstallPanel />
    {result.kind === 'available' && result.value.kind !== 'unavailable' ? <Invitation invite={result.value} />
      : <section aria-labelledby="invite-finn-title">
        <h2 id="invite-finn-title">Invite friends</h2>
        <p role="status">{result.kind === 'loading' ? 'Loading sharing options…' : 'Sharing is unavailable here.'}</p>
      </section>}
  </div>
}
