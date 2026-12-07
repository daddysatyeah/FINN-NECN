import { useEffect, useState } from 'react'
import type { CSSProperties, RefObject } from 'react'
import { Link } from 'react-router'
import { heroCardLayout, heroDate, heroFormats } from '../../shared/hero-card'
import type { HeroCard, HeroFormat, HeroVerification, QrEdition } from '../../shared/hero-card'
import { graduationArtwork } from '../../shared/graduation-avatars'
import type { GraduationAvatar } from '../../shared/graduation-avatars'
import type { SessionState } from '../../shared/phase-02'
import { Companion, Icon } from './Icon'
import { useAvatarPreference } from './avatar-preference'
import { useDynamicFeedback } from './dynamic-feedback'
import { useRead } from './use-read'
import './hero-card.css'

const formats = [
  { id: 'story', label: 'Story' },
  { id: 'portrait', label: 'Portrait' },
  { id: 'square', label: 'Square' },
] as const

export function HeroCardPage({ slug, heading }: { slug?: string; heading: RefObject<HTMLHeadingElement | null> }) {
  const { selection, revision: avatarRevision } = useAvatarPreference()
  const [revision, setRevision] = useState(0)
  const session = useRead<SessionState>('/api/session')
  const card = useRead<HeroCard>('/api/me/hero-card' + (slug ? '/' + slug : ''), revision + avatarRevision, true)
  const next = '/hero-card' + (slug ? '/' + slug : '')
  return <div className="hero-card-page">
    <Link className="hero-back" to="/campus-heroes"><Icon name="back" /> Campus Heroes</Link>
    <h1 ref={heading} tabIndex={-1}>Campus Hero card</h1>
    {card.kind === 'loading' ? <p role="status">Loading your card…</p>
      : card.kind === 'available' ? <HeroEditor card={card.value} avatar={selection} refresh={() => setRevision((n) => n + 1)} />
        : session.kind === 'available' && (session.value.kind !== 'member' || !session.value.profile)
          ? <Link className="hero-primary" to={'/profile?' + new URLSearchParams({ next })}>Sign in to view your card</Link>
          : <p role="status">No active Campus Hero card is available for this account.</p>}
  </div>
}

export function HeroVerificationPage({ code }: { code: string }) {
  const result = useRead<HeroVerification>('/api/public/hero/' + code)
  return <div className="hero-verification">
    {result.kind === 'loading' ? <p role="status">Checking verification…</p>
      : result.kind === 'unavailable' ? <p role="status">This verification link is unavailable, expired or revoked.</p>
        : <>
          <p className="hero-verified"><Icon name="star" /> Verified mutual return</p>
          <p>Recovered on {heroDate(result.value.recoveredOn)} at NECN.</p>
          <p>Verification ends {heroDate(result.value.expiresAt)}.</p>
        </>}
    <Link className="back-link" to="/"><Icon name="back" /> Back to home</Link>
  </div>
}

function artworkPath(card: HeroCard, edition: QrEdition) {
  return `/api/me/hero-card/${card.slug}/qr?edition=${edition}`
}

function HeroEditor({ card, avatar, refresh }: { card: HeroCard; avatar: GraduationAvatar | null; refresh: () => void }) {
  const feedback = useDynamicFeedback()
  const [format, setFormat] = useState<HeroFormat>('portrait')
  const [edition, setEdition] = useState<QrEdition>('mono')
  const [showItem, setShowItem] = useState(!!card.item)
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [clipboardFailed, setClipboardFailed] = useState(false)
  const [preview, setPreview] = useState<'private' | 'public'>('private')

  async function changeVerification(enable: boolean) {
    if (busy || (enable && !consent)) return
    setBusy(true)
    setMessage('')
    try {
      const result = await fetch(`/api/me/hero-card/${card.slug}/verification`, {
        method: enable ? 'POST' : 'DELETE',
        ...(enable ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: true }) } : {}),
      })
      if (result.status !== 204) throw new Error()
      setConsent(false)
      setClipboardFailed(false)
      if (!enable) setPreview('private')
      setMessage(enable ? 'Verification link enabled.' : 'Verification link revoked.')
      refresh()
    } catch {
      setMessage('The verification link couldn’t be updated.')
    } finally { setBusy(false) }
  }

  async function copyLink() {
    if (!card.verification) return
    try {
      await navigator.clipboard.writeText(card.verification)
      setMessage('Verification link copied.')
      feedback('copied')
    } catch {
      setClipboardFailed(true)
    }
  }

  async function exportCard(share: boolean) {
    if (!card.verification || busy) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/me/hero-card/' + card.slug, { cache: 'no-store' })
      if (!response.ok) throw new Error()
      const current: HeroCard = await response.json()
      if (current.verification !== card.verification) {
        refresh()
        setMessage('The verification link has changed. Review the card again.')
        return
      }
      const { makeHeroImage, saveHeroFile } = await import('./hero-card-export')
      const file = await makeHeroImage(current, format, showItem, artworkPath(current, edition))
      if (share && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({ title: 'FINN Campus Hero', files: [file] })
        feedback('shared')
      } else {
        saveHeroFile(file)
        setMessage(share ? 'File sharing isn’t available here. Card downloaded instead.' : 'Card downloaded.')
      }
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) setMessage('The card couldn’t be exported.')
    } finally { setBusy(false) }
  }

  return <div className="hero-workspace">
    <div className="hero-preview">
      {card.verification && <div className="hero-preview-mode" role="group" aria-label="Card preview">
        <button type="button" aria-pressed={preview === 'private'} onClick={() => setPreview('private')}>Private card</button>
        <button type="button" aria-pressed={preview === 'public'} onClick={() => setPreview('public')}>Shareable image</button>
      </div>}
      {card.verification && preview === 'public'
        ? <ShareablePreview key={JSON.stringify([card.verification, card.name, card.item, card.recoveredAt, edition, format, showItem])}
          card={card} edition={edition} showItem={showItem} format={format} />
        : <CardArtwork card={card} avatar={avatar} edition={edition} showItem={showItem} format={format} />}
    </div>
    <section className="hero-controls" aria-label="Share and export">
      <h2>Share your card</h2>
      {card.item && <label className="hero-check">
        <input type="checkbox" checked={showItem} onChange={(event) => setShowItem(event.currentTarget.checked)} />
        Include the recovered item
      </label>}
      {!card.verification ? <div className="hero-consent">
        <label className="hero-check"><input type="checkbox" checked={consent} onChange={(event) => setConsent(event.currentTarget.checked)} />
          Create a public verification link</label>
        <p>The verification page shows the recovery date. You can revoke the link.</p>
        <button className="hero-primary" type="button" disabled={busy || !consent}
          onClick={() => void changeVerification(true)}>Enable verification link</button>
      </div> : <>
        <fieldset disabled={busy}>
          <legend>Image format</legend>
          <div className="hero-options">{formats.map(({ id, label }) => <label key={id}>
            <input type="radio" name="hero-format" value={id} checked={format === id} onChange={() => setFormat(id)} />
            <span>{label}<small>1080 × {heroFormats[id]}</small></span>
          </label>)}</div>
        </fieldset>
        <fieldset disabled={busy}>
          <legend>QR edition</legend>
          <div className="hero-options">{([{ id: 'mono', label: 'Monochrome' }, { id: 'blue', label: 'Electric Blue' }] as const)
            .map(({ id, label }) => <label key={id}>
              <input type="radio" name="hero-edition" value={id} checked={edition === id} onChange={() => setEdition(id)} />
              <span>{label}</span>
            </label>)}</div>
        </fieldset>
        <p>Shared images use the FINN badge in place of the private portrait. Copies can remain after a link is revoked.</p>
        <div className="hero-actions">
          <button type="button" className="hero-primary" disabled={busy} onClick={() => void exportCard(true)}>Share hero card</button>
          <button type="button" className="hero-secondary" disabled={busy} onClick={() => void exportCard(false)}>Download card</button>
        </div>
        <div className="hero-link-actions">
          <button type="button" onClick={() => void copyLink()}>Copy verification link</button>
          <button type="button" disabled={busy} onClick={() => void changeVerification(false)}>Revoke link</button>
          <a href={artworkPath(card, edition) + '&download=1'}>QR PNG</a>
          <a href={artworkPath(card, edition) + '&download=1&format=svg'}>QR SVG</a>
        </div>
        {clipboardFailed && <input className="hero-copy-field" aria-label="Verification URL" readOnly
          value={card.verification} onFocus={(event) => event.currentTarget.select()} />}
        {new URL(card.verification).hostname === '127.0.0.1' && <p>This local verification link opens only on this computer.</p>}
      </>}
      {message && <p role="status">{message}</p>}
    </section>
  </div>
}

function ShareablePreview({ card, edition, showItem, format }: { card: HeroCard; edition: QrEdition; showItem: boolean; format: HeroFormat }) {
  const [image, setImage] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    let active = true
    let url: string | undefined
    void import('./hero-card-export').then(({ makeHeroImage }) => makeHeroImage(card, format, showItem, artworkPath(card, edition)))
      .then((file) => {
        if (!active) return
        url = URL.createObjectURL(file)
        setImage(url)
      }).catch(() => { if (active) setUnavailable(true) })
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [card, edition, format, showItem])

  return <figure className="hero-share-preview">
    <div style={{ aspectRatio: `1080 / ${heroFormats[format]}` }}>
      {image ? <img src={image} alt="Shareable Campus Hero card with FINN badge" width="1080" height={heroFormats[format]} />
        : <p role="status">{unavailable ? 'The shareable image couldn’t be rendered.' : 'Preparing shareable image…'}</p>}
    </div>
    <figcaption>Public export · 1080 × {heroFormats[format]}</figcaption>
  </figure>
}

function CardArtwork({ card, avatar, edition, showItem, format }: {
  card: HeroCard; avatar: GraduationAvatar | null; edition: QrEdition; showItem: boolean; format: HeroFormat
}) {
  const [failedAvatar, setFailedAvatar] = useState<string | null>(null)
  const [failedQr, setFailedQr] = useState<string | null>(null)
  const art = avatar ? graduationArtwork(avatar) : null
  const qr = card.verification ? artworkPath(card, edition) : null
  const qrKey = card.verification && edition + ':' + card.verification
  const layout = heroCardLayout(format)
  const cqw = (value: number) => `${100 * value / layout.width}cqw`
  const geometry = {
    aspectRatio: `${layout.width} / ${layout.height}`,
    '--hero-cover': cqw(layout.cover), '--hero-title': cqw(layout.title), '--hero-details': cqw(layout.details),
    '--hero-footer': cqw(layout.footer), '--hero-medallion-top': cqw(layout.medallionTop),
    '--hero-medallion-size': cqw(layout.medallionSize),
  } as CSSProperties
  return <article className="hero-graphic" aria-label="Campus Hero card preview" style={geometry}>
    <div className="hero-cover">
      <header>
        <span className="hero-brand">FINN</span>
        <span>NECN<br />Lost &amp; Found</span>
        <span className="hero-mark"><Icon name="star" /> Campus<br />Heroes</span>
      </header>
      <div className="hero-medallion" aria-hidden="true">
        <span className="hero-laurel left" /><span className="hero-laurel right" />
        <div className="hero-frame">
          {art && art !== failedAvatar ? <img key={art} src={art} alt="" onError={() => setFailedAvatar(art)} />
            : <Icon name="star" />}
        </div>
        <span className="hero-spark first" /><span className="hero-spark second" /><span className="hero-spark third" />
      </div>
      <div className="hero-ribbon"><span>Campus Hero</span></div>
    </div>
    <div className="hero-paper">
      <div className="hero-dedication">
        <p className="hero-thanks">Thank you!</p>
        {card.name && <h2>{card.name}</h2>}
        <p>For helping return an item at NECN.</p>
      </div>
      <dl className="hero-details">
        {showItem && card.item && <div><dt>Item returned</dt><dd>{card.item}</dd></div>}
        <div><dt>Recovered on</dt><dd>{heroDate(card.recoveredAt)}</dd></div>
      </dl>
      <footer>
        <div className="hero-footer-brand"><span className="hero-companion"><Companion /></span><span>Lost &amp; Found at NECN</span></div>
        {qr && qrKey !== failedQr ? <a className="hero-qr" href={card.verification ?? undefined}>
          <img key={qrKey ?? undefined} src={qr} alt="Scan to verify this Campus Hero card" width="300" height="300" onError={() => setFailedQr(qrKey)} />
        </a> : <small>{qr ? 'Verification QR unavailable.' : 'Verification link off'}</small>}
      </footer>
    </div>
  </article>
}
