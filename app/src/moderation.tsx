import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import type { SessionState } from '../../shared/phase-02'
import { resubmissionGuidance, reviewExplanations } from '../../shared/phase-07'
import type { ModerationStatus } from '../../shared/phase-07'
import { useRead } from './phase-02'
import { WithdrawAction } from './withdraw-action'
import './support.css'

const actionLabels = { warning: 'Warning', '24_hours': '24-hour restriction', '7_days': 'Seven-day restriction' }
const stateLabels = { held: 'Under review', confirmed: 'Confirmed misuse', published: 'Published', rejected: 'Not published', withdrawn: 'Withdrawn' }
const concernLabels = { spam: 'Spam', irrelevant: 'Irrelevant content', abusive: 'Abusive content', privacy: 'Privacy concern' }

function dateTime(value: string) {
  return new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

async function submit(path: string, data: object) {
  const response = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data), signal: AbortSignal.timeout(12_000) })
  const result = await response.json()
  if (response.ok && result.state === 'pending') return
  if (response.ok && result.state === 'needs_evidence') throw new Error('Add new information before resubmitting your appeal.')
  if (response.status === 409) throw new Error('An appeal for this decision is already pending.')
  if (response.status === 404) throw new Error('That report or decision is unavailable.')
  if (response.status === 429) throw new Error('Too many attempts. Try again later.')
  if (response.status === 403) throw new Error('This action is unavailable to your account.')
  throw new Error('The submission couldn’t be confirmed. Try again.')
}

function Appeal({ id, onSaved, followUp = false }: { id: string; onSaved: () => void; followUp?: boolean }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const explanation = String(new FormData(event.currentTarget).get('explanation') ?? '').trim()
    if (!explanation) { setError('Explain why the decision should be reviewed.'); return }
    setBusy(true)
    setError('')
    try {
      await submit(`/api/me/moderation/${id}/appeal`, { explanation })
      onSaved()
    } catch (failure) {
      setError(failure instanceof Error && failure.name === 'Error' ? failure.message : 'The appeal couldn’t be confirmed.')
    } finally { setBusy(false) }
  }
  return <details>
    <summary>{followUp ? 'Add information' : 'Appeal this decision'}</summary>
    <form className="moderation-form" onSubmit={send}>
      <label>{followUp ? 'What new information should the reviewer consider?' : 'Why should this decision be reviewed?'}
        <textarea name="explanation" maxLength={1200} required /></label>
      <p>Keep contact details and identity documents out of your appeal. An unresolved appeal stays pending.</p>
      <button className="account-button" type="submit" disabled={busy}>{followUp ? 'Send information' : 'Submit appeal'}</button>
      {error && <p role="status">{error}</p>}
    </form>
  </details>
}

function reportSlug(input: string) {
  if (/^[A-Za-z0-9_-]{8,80}$/.test(input)) return input
  try {
    const url = new URL(input, window.location.origin)
    return url.origin === window.location.origin ? /^\/reports\/([A-Za-z0-9_-]{8,80})$/.exec(url.pathname)?.[1] : undefined
  } catch { return undefined }
}

function Concern({ onSaved }: { onSaved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const form = event.currentTarget
    const data = new FormData(form)
    const slug = reportSlug(String(data.get('report') ?? '').trim())
    if (!slug) { setError('Paste a public FINN report link.'); return }
    setBusy(true)
    setError('')
    try {
      await submit('/api/me/moderation/concerns', { slug, reason: data.get('reason'), detail: data.get('detail') })
      form.reset()
      onSaved()
    } catch (failure) {
      setError(failure instanceof Error && failure.name === 'Error' ? failure.message : 'The concern couldn’t be confirmed.')
    } finally { setBusy(false) }
  }
  return <details>
    <summary>Report misuse</summary>
    <form className="moderation-form" onSubmit={send}>
      <label>Public FINN report link<input name="report" maxLength={300} required /></label>
      <label>Concern<select name="reason">{Object.entries(concernLabels).map(([value, label]) =>
        <option key={value} value={value}>{label}</option>)}</select></label>
      <label>Details (optional)<textarea name="detail" maxLength={500} /></label>
      <button className="account-button" type="submit" disabled={busy}>Submit concern</button>
      {error && <p role="status">{error}</p>}
    </form>
  </details>
}

function AccountModeration() {
  const [refresh, setRefresh] = useState(0)
  const [message, setMessage] = useState('')
  const result = useRead<ModerationStatus>('/api/me/moderation', refresh, true)
  const saved = (text: string) => { setMessage(text); setRefresh((value) => value + 1) }
  if (result.kind === 'loading') return <p role="status">Loading moderation status…</p>
  if (result.kind === 'unavailable') return <p>Moderation status is unavailable.</p>
  const status = result.value
  return <div className="moderation-list">
    {status.restrictedUntil && <section className="moderation-restriction">
      <h2>Posting restricted</h2>
      <p>Until <time dateTime={status.restrictedUntil}>{dateTime(status.restrictedUntil)}</time>. You can browse and submit an appeal.</p>
    </section>}
    {message && <p role="status">{message}</p>}
    <h2>Decisions on your account</h2>
    {!status.cases.length && <p>No moderation decisions yet.</p>}
    {status.cases.map((review) => <article className="moderation-decision" key={review.id}>
      <h3>{review.name ?? (review.action ? actionLabels[review.action] : 'Photo-only report')}</h3>
      <p>{stateLabels[review.state]} · <time dateTime={review.at}>{dateTime(review.at)}</time></p>
      <p>{reviewExplanations[review.reason]}</p>
      {review.photoReviewNote && <p>{review.photoReviewNote}</p>}
      {review.state === 'held' && review.reason !== 'confirmed_solicitation' && <p>{resubmissionGuidance[review.reason]}</p>}
      {review.until && <p>Restriction until <time dateTime={review.until}>{dateTime(review.until)}</time>.</p>}
      {review.state === 'held' && review.vision === 'possible_screenshot' && <p>A photo may be a screenshot. Replace it with a photo of the item.</p>}
      {review.state === 'held' && review.vision === 'unavailable' && <p>Image assistance was unavailable. Your report remains private.</p>}
      {review.state === 'held' && review.kind === 'lost' && <p>You can submit a corrected complaint with the item name and no photo after withdrawing this one.</p>}
      {review.state === 'held' && review.reportId && <WithdrawAction path={`/api/me/reports/${review.reportId}`}
        label="Withdraw report" explanation="This closes the report and cancels photo review. FINN retains the record privately."
        onSaved={() => saved('Report withdrawn. You can submit a corrected report.')} />}
      {review.appealWithdrawnAt ? <p>Appeal withdrawn. The original decision remains in effect.</p>
        : review.appealState === 'reopened' ? <p>Appeal reviewed. Photo review reopened. {review.appealNote}</p>
        : review.appealAt && review.state === 'published' ? <p>Report published. Photo review is complete.</p>
        : review.appealAt && review.state === 'withdrawn' ? <p>Report withdrawn. Photo review has ended.</p>
        : review.appealAt ? <>
          {review.appealState === 'needs_evidence' ? <>
            <p>Appeal pending. More information requested. {review.appealNote}</p>
            <Appeal id={review.id} followUp onSaved={() => saved('Information saved. Appeal pending.')} />
          </> : <p>Appeal pending. Submitted <time dateTime={review.appealAt}>{dateTime(review.appealAt)}</time>. A decision requires authorized review.</p>}
          <WithdrawAction path={`/api/me/moderation/${review.id}/appeal`} label="Withdraw appeal"
            explanation="This closes the appeal without changing the decision or restriction."
            onSaved={() => saved('Appeal withdrawn.')} />
        </>
        : (review.state === 'held' || review.state === 'confirmed' || review.state === 'rejected') &&
          <Appeal id={review.id} onSaved={() => saved('Appeal submitted. Pending review.')} />}
    </article>)}
    {!status.restrictedUntil && <Concern onSaved={() => saved('Concern submitted. Pending review.')} />}
    {status.concerns.length > 0 && <section>
      <h2>Your concerns</h2>
      <ul>{status.concerns.map(({ id, reason, at }) => <li key={id}>{concernLabels[reason]} · Pending review{' '}
        <time dateTime={at}>{dateTime(at)}</time></li>)}</ul>
    </section>}
  </div>
}

export function ModerationPage() {
  const session = useRead<SessionState>('/api/session')
  if (session.kind === 'loading') return <p>Loading…</p>
  if (session.kind === 'unavailable') return <p>Moderation status is unavailable.</p>
  if (session.value.kind !== 'member' || !session.value.profile) return <Link to="/profile?next=/moderation">Sign in to view decisions or submit a concern</Link>
  return <AccountModeration />
}
