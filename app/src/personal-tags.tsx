import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import type { QrEdition } from '../../shared/hero-card'
import { compactTagArt, tagArt, tagCodePattern, tagFinderApi, tagLabelLimit, tagManagerApi, tagManagerPath } from '../../shared/personal-tags'
import type { PersonalTag, TagPage } from '../../shared/personal-tags'
import type { SessionState } from '../../shared/phase-02'
import { Icon } from './Icon'
import { useDynamicFeedback } from './dynamic-feedback'
import { QrDownloads } from './qr-downloads'
import { useRead } from './use-read'
import './personal-tags.css'

export function TagManagementPage() {
  const session = useRead<SessionState>('/api/session')
  if (session.kind === 'loading') return <p role="status">Checking your account…</p>
  if (session.kind === 'unavailable') return <p role="status">FINN Tags are unavailable right now.</p>
  if (session.value.kind !== 'member' || !session.value.profile) return <Link className="tag-control" to={`/profile?next=${tagManagerPath}`}>
    {session.value.kind === 'member' ? 'Complete your profile' : 'Sign in to manage tags'}
  </Link>
  return <TagManagement />
}

function TagManagement() {
  const feedback = useDynamicFeedback()
  const [page, setPage] = useState(0)
  const [revision, setRevision] = useState(0)
  const [label, setLabel] = useState('')
  const [preview, setPreview] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const createKey = useRef<string | null>(null)
  const result = useRead<TagPage>(`${tagManagerApi}?from=${page * 20}`, revision, true)
  const visible = result.kind === 'available' ? result.value : null
  const selected = visible?.items.find((tag) => tag.id === preview && !tag.revokedAt)

  function startRequest() {
    setBusy(true)
    setError('')
    setStatus('')
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !label.trim()) return
    startRequest()
    try {
      createKey.current ??= crypto.randomUUID()
      const response = await fetch(tagManagerApi, { method: 'POST', signal: AbortSignal.timeout(12_000),
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': createKey.current }, body: JSON.stringify({ label }) })
      const data = await response.json()
      if (response.ok && data.saved === true) {
        setPage(0)
        setRevision((value) => value + 1)
        setLabel('')
        createKey.current = null
        setStatus('Tag created.')
        feedback('tag')
      } else if (data.error === 'tag_limit') setError('You have 20 active tags. Revoke one before creating another.')
      else if (response.status === 429) setError('Too many attempts. Try again later.')
      else setError('The tag could not be created. Try again.')
    } catch { setError('The save could not be confirmed. Try again.') }
    finally { setBusy(false) }
  }

  async function revoke(id: string) {
    if (busy) return
    startRequest()
    try {
      const response = await fetch(tagManagerApi + '/' + id, { method: 'DELETE', signal: AbortSignal.timeout(12_000) })
      if (!response.ok || (await response.json()).revoked !== true) throw new Error()
      if (preview === id) setPreview(null)
      setConfirm(null)
      setRevision((value) => value + 1)
      setStatus('Tag revoked. Its QR no longer accepts tagged reports.')
    } catch { setError('Revocation could not be confirmed. Try again.') }
    finally { setBusy(false) }
  }

  return <div className="personal-tags">
    <form className="tag-create" onSubmit={(event) => void create(event)}>
      <h2>Create a tag</h2>
      <label htmlFor="tag-label">Private item label</label>
      <p id="tag-label-help">Only you can see this label. It stays off the tag.</p>
      <div className="tag-actions">
        <input id="tag-label" type="text" value={label} maxLength={tagLabelLimit} aria-describedby="tag-label-help" autoComplete="off"
          required disabled={busy} onChange={(event) => { setLabel(event.currentTarget.value); createKey.current = null }} />
        <button className="tag-control" type="submit" disabled={busy || !label.trim()}>Create tag</button>
      </div>
    </form>
    {status && <p role="status">{status}</p>}
    {error && <p role="alert">{error}</p>}
    <section className="tag-library" aria-labelledby="tag-library-title">
      <h2 id="tag-library-title">Your tags</h2>
      {result.kind === 'loading' && <p role="status">Loading tags…</p>}
      {result.kind === 'unavailable' && <p role="status">Your tags couldn’t load. <button type="button" className="tag-control" onClick={() => setRevision((value) => value + 1)}>Try again</button></p>}
      {visible && !visible.items.length && <p>No tags yet.</p>}
      {visible && visible.items.length > 0 && <ul className="tag-list">
        {visible.items.map((tag) => <li key={tag.id}>
          <div className="tag-row">
            <div><strong>{tag.label}</strong><span>{tag.revokedAt ? 'Revoked' : 'Active'}</span></div>
            {!tag.revokedAt && <div className="tag-actions">
              <button className="tag-control" type="button" aria-expanded={preview === tag.id} aria-controls={preview === tag.id ? 'tag-export' : undefined}
                onClick={() => setPreview(preview === tag.id ? null : tag.id)}>{preview === tag.id ? 'Hide QR' : 'View QR'}</button>
              <button className="tag-control" type="button" aria-expanded={confirm === tag.id} onClick={() => setConfirm(confirm === tag.id ? null : tag.id)} disabled={busy}>Revoke</button>
            </div>}
          </div>
          {confirm === tag.id && !tag.revokedAt && <div className="tag-confirm">
            <p>People will no longer be able to use this QR to submit a tagged report. Existing reports are kept.</p>
            <div className="tag-actions">
              <button type="button" className="tag-control" onClick={() => void revoke(tag.id)} disabled={busy}>Confirm revocation</button>
              <button type="button" className="tag-control" onClick={() => setConfirm(null)} disabled={busy}>Cancel</button>
            </div>
          </div>}
          {selected?.id === tag.id && <TagExport key={tag.id} tag={tag} local={visible.localPreview} />}
        </li>)}
      </ul>}
      {visible && (page > 0 || visible.more) && <div className="tag-actions">
        {page > 0 && <button type="button" className="tag-control" onClick={() => setPage((value) => value - 1)}>Previous tags</button>}
        {visible.more && page < 250 && <button type="button" className="tag-control" onClick={() => setPage((value) => value + 1)}>More tags</button>}
      </div>}
    </section>
  </div>
}

function TagExport({ tag, local }: { tag: PersonalTag; local: boolean }) {
  const [edition, setEdition] = useState<QrEdition>('mono')
  const [compact, setCompact] = useState(false)
  const [failed, setFailed] = useState(false)
  const artwork = compact ? compactTagArt : tagArt
  const url = `${tagManagerApi}/${tag.id}/art?edition=${compact ? 'mono' : edition}&style=${compact ? 'compact' : 'auto'}`
  return <section className="tag-export" id="tag-export" aria-label="Tag artwork">
    {local && <p role="note">Local preview. This QR works only on this computer.</p>}
    <fieldset className="tag-editions">
      <legend>QR edition</legend>
      <div className="tag-actions">
        <label className="tag-control"><input type="radio" name="tag-edition" checked={!compact}
          onChange={() => { setCompact(false); setFailed(false) }} /> Signature Edition</label>
        <label className="tag-control"><input type="radio" name="tag-edition" checked={compact}
          onChange={() => { setCompact(true); setFailed(false) }} /> Compact Edition</label>
      </div>
    </fieldset>
    {compact ? <p>A larger black-on-white QR for small labels.</p> : <fieldset className="tag-editions">
      <legend>QR colour</legend>
      <div className="tag-actions">
        <label className="tag-control"><input type="radio" name="tag-colour" checked={edition === 'mono'}
          onChange={() => { setEdition('mono'); setFailed(false) }} /> Monochrome</label>
        <label className="tag-control"><input type="radio" name="tag-colour" checked={edition === 'blue'}
          onChange={() => { setEdition('blue'); setFailed(false) }} /> Electric Blue</label>
      </div>
    </fieldset>}
    {failed ? <p role="status">The tag preview couldn’t load. <button className="tag-control" type="button" onClick={() => setFailed(false)}>Try again</button></p>
      : <img className={compact ? 'tag-compact-art' : undefined} width={artwork.width} height={artwork.height} src={url}
        alt={`FINN tag. ${compact ? 'Compact' : 'Signature'} Edition. Found this? Scan to help return it.`} onError={() => setFailed(true)} />}
    <QrDownloads key={url} source={url} filename={`FINN-tag-${compact ? 'compact' : edition}`} actionsClass="tag-actions" controlClass="tag-control" />
    <details className="tag-print"><summary>Print guidance</summary>
      <p>Print the original SVG on a flat, matte surface and keep the entire white margin. Start with a 30 mm square test print for Compact, or around 80 × 40 mm for Signature. Test the finished tag with a phone after attaching it. Print larger if it doesn’t scan.</p>
      <p>Digital downloads are free. Printing costs depend on where you print.</p>
    </details>
  </section>
}

export function TagFinderPage({ code }: { code: string }) {
  const state = useRead<{ active: boolean }>(tagFinderApi + (tagCodePattern.test(code) ? code : 'invalid'))
  if (state.kind === 'loading') return <p role="status">Checking FINN Tag…</p>
  if (state.kind === 'available' && state.value.active) return <div className="tag-finder">
    <p>Report what you found and where it’s kept. FINN can notify the tag owner privately after review.</p>
    <Link className="tag-control tag-primary" to={`/found?tag=${code}`}>Start a found report <Icon name="arrow" /></Link>
  </div>
  return <div className="tag-finder">
    <p role="status">This FINN Tag is unavailable.</p>
    <Link className="tag-control" to="/found">Start a standalone report</Link>
  </div>
}
