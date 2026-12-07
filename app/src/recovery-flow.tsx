import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import { IMAGE_MAX_BYTES } from '../../shared/phase-02'
import type { PublicReport, SessionState } from '../../shared/phase-02'
import type { RecoveryClaim, RecoveryPanel } from '../../shared/phase-05'
import { TurnstileChallenge, useRead } from './phase-02'
import { AvatarReaction } from './avatar-reaction'
import { useDynamicFeedback } from './dynamic-feedback'

const statuses = {
  pending: 'Pending verification', handover_pending: 'Handover pending', disputed: 'Disputed · pending review',
  returned: 'Returned', closed: 'Closed after another handover', withdrawn: 'Withdrawn by claimant',
}
const savedResults = new Set(['saved', 'replay', 'handover_pending', 'disputed', 'returned', 'accepted', 'dismissed', 'withdrawn'])
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const timelineLabels: Record<string, string> = {
  submitted: 'Claim submitted', handover_pending: 'Finder approved handover', disputed: 'Ownership disputed',
  withdrawn: 'Claim withdrawn', pending: 'Verification reopened', returned: 'Return verified',
  closed: 'Claim closed', finder_confirmed: 'Finder confirmed handover', claimant_confirmed: 'Claimant confirmed receipt',
}
const codeErrors: Record<string, string> = {
  code_required: 'Ask the finder for the handover code.',
  code_used: 'This handover code has already been used.',
  code_expired: 'This code expired. Ask the finder for a new one.',
  code_limited: 'Code attempts or issues are limited. Wait before requesting another code. If attempts are exhausted, keep the handover on hold.',
  invalid_code: 'The code does not match. Check it with the finder.',
  invalid_ownership_challenge: 'This ownership question is no longer available.',
}

async function post(url: string, payload: FormData | object, options: { token?: string; key?: string } = {}) {
  const headers = new Headers()
  if (options.token) headers.set('X-Finn-Turnstile', options.token)
  if (options.key) headers.set('Idempotency-Key', options.key)
  if (!(payload instanceof FormData)) headers.set('Content-Type', 'application/json')
  const response = await fetch(url, { method: 'POST', headers,
    body: payload instanceof FormData ? payload : JSON.stringify(payload), signal: AbortSignal.timeout(25_000) })
  const value = await response.json()
  if (response.ok && savedResults.has(value.result)) return value.result as string
  if (response.ok && typeof value.code === 'string' && /^\d{8}$/.test(value.code)) return value.code as string
  if (Object.hasOwn(codeErrors, value.error)) throw new Error(codeErrors[value.error])
  if (value.error === 'dispute_blocked') throw new Error('Ownership is disputed. Handover remains pending.')
  if (value.error === 'invalid_linked_complaint') throw new Error('That complaint can’t be linked. Choose an open complaint of your own.')
  if (value.error === 'private_custody_location') throw new Error('Enter a campus location without private contact details.')
  if (response.status === 409) throw new Error('This item changed or you already submitted a request. Refresh and check its status.')
  if (response.status === 413) throw new Error('Choose a photo of 5,000,000 bytes or less.')
  if (response.status === 401) throw new Error('Sign in again to continue.')
  if (value.error === 'account_restricted') throw new Error('Posting is temporarily restricted. See Moderation and appeals in Settings.')
  if (response.status === 403) throw new Error('This action isn’t available to your account.')
  throw new Error('The update couldn’t be confirmed. Check the item status and try again.')
}

function SubmissionForm({ kind, endpoint, panel, siteKey, done }: {
  kind: 'claim' | 'custody'; endpoint: string; panel: RecoveryPanel; siteKey: string; done: (text: string) => void
}) {
  const [token, setToken] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [validPhoto, setValidPhoto] = useState(true)
  const key = useRef<string | null>(null)
  const active = useRef(false)
  const claim = kind === 'claim'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (active.current || !token || !validPhoto) return
    const inputs = new FormData(event.currentTarget)
    const file = inputs.get('photo')
    const detail = String(inputs.get('detail') ?? '').trim()
    if (claim && !detail && !(file instanceof File && file.size)) {
      setMessage('Add an identifying detail or a reference photo.')
      return
    }
    active.current = true
    setBusy(true)
    setMessage('')
    key.current ??= crypto.randomUUID()
    try {
      let payload: FormData | { location: FormDataEntryValue | null; note: FormDataEntryValue | null }
      if (claim) {
        payload = new FormData()
        payload.set('claim', JSON.stringify({ detail, lostSlug: inputs.get('lostSlug') ?? '',
          challengeResponse: String(inputs.get('challengeResponse') ?? '').trim() || undefined }))
        if (file instanceof File && file.size) payload.set('photo', file)
      } else payload = { location: inputs.get('location'), note: inputs.get('note') }
      await post(endpoint + (claim ? '/claims' : '/custody'), payload, { token, key: key.current })
      done(claim ? 'Claim submitted. Ownership verification pending.' : 'Location suggestion submitted for finder review.')
    } catch (error) {
      setMessage(error instanceof Error && error.name === 'Error' ? error.message : 'The update couldn’t be confirmed. Try again.')
      setToken(null)
      setAttempt((value) => value + 1)
    } finally {
      active.current = false
      setBusy(false)
    }
  }

  return <form className="recovery-form" onSubmit={submit}>
    <h2>{claim ? 'Is it yours?' : 'Item location'}</h2>
    {claim ? <>
      <p>Only you and the finder can see this evidence.</p>
      <label>Describe your item<textarea name="detail" maxLength={1200} placeholder="Something only you would know" /></label>
      {panel.challengePrompt && <label>{panel.challengePrompt} <small>Optional private answer</small>
        <textarea name="challengeResponse" maxLength={600} />
      </label>}
      <label>Proof of ownership <small>Optional</small>
        <input name="photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => {
          const file = event.target.files?.[0]
          const valid = !file || (file.size > 0 && file.size <= IMAGE_MAX_BYTES && imageTypes.has(file.type))
          setValidPhoto(valid)
          setMessage(valid ? '' : 'Choose a JPG, PNG or WebP photo of 5,000,000 bytes or less.')
        }} />
      </label>
      {panel.losses.length > 0 && <label>Link your lost complaint <small>Optional</small>
        <select name="lostSlug"><option value="">No linked complaint</option>{panel.losses.map(({ slug, name }) =>
          <option key={slug} value={slug}>{name ?? 'Photo-only complaint'}</option>)}</select>
      </label>}
    </> : <>
      <label>Where did you see it?<input name="location" required maxLength={200} placeholder="Type location" /></label>
      <label>Additional details <small>Optional</small><textarea name="note" maxLength={500} /></label>
    </>}
    <TurnstileChallenge key={attempt} siteKey={siteKey} action={kind} onToken={setToken} />
    <button type="submit" className="report-action" disabled={!token || busy || !validPhoto}>
      {busy ? 'Submitting…' : claim ? 'Submit claim' : 'Submit update'}
    </button>
    {message && <p role="status">{message}</p>}
  </form>
}

function HandoverCode({ path, version, finder, busy, refresh, confirm }: {
  path: string; version: number; finder: boolean; busy: boolean; refresh: () => void; confirm: (code: string) => void
}) {
  const [input, setInput] = useState('')
  const [issued, setIssued] = useState<{ code: string; expires: Date } | null>(null)
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  async function issue() {
    if (sending) return
    setSending(true)
    setError('')
    try {
      const code = await post(path, { action: 'issue_code', version })
      setIssued({ code, expires: new Date(Date.now() + 10 * 60_000) })
      refresh()
    } catch (failure) {
      setError(failure instanceof Error && failure.name === 'Error' ? failure.message : 'The code couldn’t be confirmed.')
    } finally { setSending(false) }
  }
  if (finder) return <div className="handover-code">
    <button className="item-text-button" type="button" disabled={busy || sending} onClick={() => void issue()}>
      {issued ? 'Issue a new code' : 'Get handover code'}
    </button>
    {issued && <p role="status">Code <strong>{issued.code}</strong>. Show it to the claimant at handover.
      {' '}Expires at <time dateTime={issued.expires.toISOString()}>{issued.expires.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>.</p>}
    {error && <p role="status">{error}</p>}
  </div>
  return <form className="recovery-form handover-code" onSubmit={(event) => {
    event.preventDefault()
    if (/^\d{8}$/.test(input)) confirm(input)
  }}>
    <label>Handover code<input inputMode="numeric" autoComplete="off" value={input} maxLength={8} pattern="[0-9]{8}"
      onChange={(event) => setInput(event.currentTarget.value)} required /></label>
    <button className="report-action" type="submit" disabled={busy || !/^\d{8}$/.test(input)}>Confirm receipt with code</button>
  </form>
}

function ClaimRecord({ claim, finder, panel, endpoint, mutable, canStart, busy, act, refresh }: {
  claim: RecoveryClaim; finder: boolean; panel: RecoveryPanel; endpoint: string; mutable: boolean; canStart: boolean; busy: boolean
  act: (path: string, body: object) => void
  refresh: () => void
}) {
  const url = `${endpoint}/claims/${claim.id}`
  const confirmed = finder ? claim.finderConfirmed : claim.claimantConfirmed
  const actionable = claim.status === 'pending' || claim.status === 'handover_pending'
  const submit = (action: string) => act(url + '/review', { action, version: claim.version })
  return <li>
    <strong>{statuses[claim.status]}</strong>
    <time dateTime={claim.createdAt}>{new Date(claim.createdAt).toLocaleDateString('en-IN')}</time>
    {(claim.hasPhoto || claim.detail || claim.challengeResponse) && <details>
      <summary>Ownership evidence</summary>
      {claim.detail && <p className="claim-evidence">{claim.detail}</p>}
      {claim.hasPhoto && <a className="item-text-button" href={url + '/photo'} target="_blank" rel="noreferrer">Open private evidence photo</a>}
      {claim.challengeResponse && <p className="claim-evidence">Private response · {claim.challengeResponse}</p>}
      {finder && panel.expectedAnswer && claim.challengeResponse && <p className="claim-evidence">Expected answer · {panel.expectedAnswer}</p>}
    </details>}
    {claim.status === 'handover_pending' && <>
      <p>{claim.finderConfirmed ? 'Finder confirmed.' : 'Finder confirmation pending.'}{' '}
        {claim.claimantConfirmed ? 'Claimant confirmed.' : 'Claimant confirmation pending.'}</p>
      {confirmed && <p>Your confirmation was recorded.</p>}
    </>}
    {panel.canWrite && actionable && mutable && <div className="recovery-buttons">
      {canStart && claim.status === 'pending' && !panel.disputed && <button type="button" className="report-action" disabled={busy}
        onClick={() => submit('start')}>Approve for handover</button>}
      {claim.status === 'handover_pending' && !confirmed && !panel.disputed && (finder || !claim.requiresCode) && <button type="button" className="report-action" disabled={busy}
        onClick={() => submit('confirm')}>{finder ? 'I handed the item back' : 'I received the item'}</button>}
      <button type="button" className="item-text-button" disabled={busy} onClick={() => submit('dispute')}>Dispute ownership</button>
    </div>}
    {panel.canWrite && mutable && claim.status === 'handover_pending' && !panel.disputed &&
      (finder ? !claim.claimantConfirmed : claim.requiresCode && !claim.claimantConfirmed) && <HandoverCode
        key={claim.version} path={url + '/review'} version={claim.version} finder={finder} busy={busy} refresh={refresh}
        confirm={(code) => act(url + '/review', { action: 'confirm_code', version: claim.version, code })} />}
    {!finder && mutable && (actionable || claim.status === 'disputed') && <details>
      <summary>Withdraw my claim</summary>
      <p>Withdrawing does not decide ownership. If someone has already confirmed a handover, the claim needs authorized review.</p>
      <button type="button" className="item-text-button" disabled={busy} onClick={() => submit('withdraw')}>Confirm withdrawal</button>
    </details>}
    {!!claim.timeline?.length && <details>
      <summary>Recovery timeline</summary>
      <ol className="item-journey">
        {claim.timeline.map(({ event, at, version }) => <li key={`${event}:${version}`}>
          <strong>{version < claim.version && event.endsWith('_confirmed') ? 'Previous attempt · ' : ''}{timelineLabels[event]}</strong>
          <time dateTime={at}>{new Date(at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time>
        </li>)}
      </ol>
    </details>}
  </li>
}

function MemberActions({ report, session, refreshItem }: {
  report: PublicReport; session: Extract<SessionState, { kind: 'member' }>; refreshItem: () => void
}) {
  const feedback = useDynamicFeedback()
  const endpoint = `/api/me/found/${report.slug}`
  const [revision, setRevision] = useState(0)
  const panelState = useRead<RecoveryPanel>(endpoint, revision, true)
  const [params, change] = useSearchParams()
  const activeAction = params.get('action')
  const [message, setMessage] = useState('')
  const [celebrate, setCelebrate] = useState(false)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const open = report.recoveryState === 'open' || report.recoveryState === 'reserved'

  function refresh() { setRevision((value) => value + 1); refreshItem() }
  async function act(path: string, body: object) {
    if (working.current) return
    working.current = true
    setBusy(true)
    try {
      const outcome = await post(path, body)
      setCelebrate(outcome === 'returned')
      if (outcome === 'returned') feedback('recovered')
      setMessage(outcome === 'returned' ? 'Return confirmed.' : outcome === 'disputed' ? 'Ownership disputed. Handover is on hold.'
        : outcome === 'withdrawn' ? 'Claim withdrawn.' : outcome === 'accepted' ? 'Custody updated.' : outcome === 'dismissed' ? 'Suggestion dismissed.'
          : '')
    } catch (error) {
      setMessage(error instanceof Error && error.name === 'Error' ? error.message : 'The update couldn’t be confirmed.')
    } finally {
      working.current = false
      setBusy(false)
      refresh()
    }
  }

  if (panelState.kind !== 'available') return activeAction ? <p role="status">{panelState.kind === 'loading'
    ? 'Loading recovery options…' : 'Recovery options are unavailable.'}</p> : null
  const panel = panelState.value
  const finder = panel.role === 'finder'
  const activeClaim = panel.claims.some((claim) => claim.status !== 'closed')
  const verifiedReturn = report.recoveryState === 'recovered' && panel.claims.some((claim) => claim.status === 'returned')
  const hasPendingSuggestion = panel.suggestions.some((suggestion) => suggestion.status === 'pending')
  const entry = !finder && open && panel.canWrite
  const formKind = entry && activeAction === 'claim' && !activeClaim ? 'claim'
    : entry && activeAction === 'location' && !hasPendingSuggestion ? 'custody' : null

  return <section className="item-recovery" aria-label="Item recovery">
    <div className="recovery-buttons">
      {entry && !activeClaim && activeAction !== 'claim' && <Link className="report-action" to="?action=claim">This is mine</Link>}
      {entry && !hasPendingSuggestion && activeAction !== 'location' && <Link className="item-text-button" to="?action=location">Update item location</Link>}
      {(panel.claims.length > 0 || panel.suggestions.length > 0) && <button type="button" className="item-text-button"
        disabled={busy} onClick={() => { setMessage(''); setCelebrate(false); refresh() }}>Refresh status</button>}
    </div>
    {formKind && <SubmissionForm key={formKind} kind={formKind} endpoint={endpoint} panel={panel} siteKey={session.turnstileSiteKey} done={(text) => {
      setMessage(text)
      change({}, { replace: true })
      refresh()
    }} />}
    {activeAction && !panel.canWrite && <p>Submitting changes isn’t available to your account. <Link to="/moderation">Moderation and appeals</Link></p>}
    {panel.disputed && <p role="status">Ownership is disputed. Handover is on hold pending authorized review or a safe claimant withdrawal.</p>}
    {message && <p role="status">{message}</p>}
    {(celebrate || verifiedReturn) && <AvatarReaction />}
    {finder && verifiedReturn && <p><Link className="report-action" to={`/hero-card/${report.slug}`}>View Campus Hero card</Link></p>}
    {panel.claims.length > 0 && <>
      <h2>{finder ? 'Ownership claims' : 'Your claim'}</h2>
      <ul className="recovery-records">{panel.claims.map((claim) => <ClaimRecord key={claim.id} claim={claim}
        finder={finder} panel={panel} endpoint={endpoint} mutable={open} canStart={finder && report.recoveryState === 'open'}
        busy={busy} act={act} refresh={refresh} />)}</ul>
    </>}
    {panel.suggestions.length > 0 && <>
      <h2>{finder ? 'Location suggestions' : 'Your location suggestions'}</h2>
      <ul className="recovery-records">{panel.suggestions.map(({ id, location, note, status, stale }) => <li key={id}>
        <strong>{location}</strong><p>{status === 'pending' ? stale ? 'Custody has changed since this suggestion.' : 'Pending finder review'
          : status === 'accepted' ? 'Accepted' : 'Dismissed'}</p>
        {note && <p className="claim-evidence">{note}</p>}
        {finder && panel.canWrite && status === 'pending' && <div className="recovery-buttons">
          {open && !stale && <button type="button" className="report-action" disabled={busy}
            onClick={() => void act(`${endpoint}/custody/${id}/review`, { action: 'accepted' })}>Confirm custody</button>}
          <button type="button" className="item-text-button" disabled={busy}
            onClick={() => void act(`${endpoint}/custody/${id}/review`, { action: 'dismissed' })}>Dismiss suggestion</button>
        </div>}
      </li>)}</ul>
    </>}
  </section>
}

export function RecoveryActions({ report, refreshItem }: { report: PublicReport; refreshItem: () => void }) {
  const read = useRead<SessionState>('/api/session')
  const [params] = useSearchParams()
  const action = params.get('action')
  if (read.kind !== 'available') return null
  if (read.value.kind === 'member' && read.value.profile) return <MemberActions report={report} session={read.value} refreshItem={refreshItem} />
  if (report.recoveryState === 'recovered' || report.recoveryState === 'closed') return null
  if (action === 'claim' || action === 'location') return <section className="item-recovery">
    <h2>{action === 'claim' ? 'Is it yours?' : 'Item location'}</h2>
    <Link className="report-action" to={`/profile?${new URLSearchParams({ next: `/reports/${report.slug}?action=${action}` })}`}>
      {read.value.kind === 'guest' ? 'Sign in to continue' : 'Finish setting up your profile'}
    </Link>
  </section>
  return <div className="recovery-buttons item-recovery">
    <Link className="report-action" to="?action=claim">This is mine</Link>
    <Link className="item-text-button" to="?action=location">Update item location</Link>
  </div>
}
