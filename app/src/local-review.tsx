import { useRef, useState } from 'react'
import type { FormEvent } from 'react'
import type { ReviewCase, ReviewDecision, ReviewSummary } from '../../shared/local-review'
import { reviewExplanations } from '../../shared/phase-07'
import type { ReviewReason, VisionState } from '../../shared/phase-07'
import { useRead } from './use-read'
import './phase-02.css'
import './support.css'
import './local-review.css'

const queuePath = '/api/local-review'
const casePath = ({ kind, id }: ReviewSummary) => `${queuePath}/${kind}/${id}`
const labels = { photo: 'Photo review', appeal: 'Appeal', dispute: 'Disputed claim' }
const decisions: Record<ReviewDecision, string> = {
  approve: 'Approve and publish',
  reject: 'Reject publication',
  request_evidence: 'Request more information',
  reopen_photo: 'Reopen photo review',
  keep_pending: 'Keep on hold',
  resume_verification: 'Resume verification',
}
const imageAdvisory: Record<VisionState, string> = {
  not_requested: 'No advisory check recorded.',
  queued: 'Advisory check pending.',
  working: 'Advisory check in progress.',
  unavailable: 'Advisory check unavailable.',
  possible_screenshot: 'Possible screenshot. Inspect the submitted images.',
  no_cue: 'No screenshot cue detected. Inspect every image for private or unsafe content.',
}
const initialActions: Record<string, string> = {
  warning: 'Warning', '24_hours': '24-hour restriction', '7_days': 'Seven-day restriction',
  held: 'Held', rejected: 'Rejected',
}

function factText(label: string, text: string) {
  if (label === 'Image advisory') return imageAdvisory[text as VisionState] ?? 'Advisory check unavailable.'
  if (label === 'Hold reason' || label === 'Original reason') return reviewExplanations[text as ReviewReason] ?? text
  if (label === 'Original action') return initialActions[text] ?? text
  return text
}

function ReviewForm({ record, onSaved }: { record: ReviewCase; onSaved: (message: string) => void }) {
  const [loaded, setLoaded] = useState<number[]>([])
  const [decision, setDecision] = useState<ReviewDecision | ''>('')
  const [reviewed, setReviewed] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const working = useRef(false)
  const request = useRef<{ body: string; key: string }>(null)
  const path = casePath(record)
  const verify = decision === 'approve' || decision === 'resume_verification'
  const hasRequiredMedia = (decision !== 'approve' || record.photos.length > 0) && record.photos.every((slot) => loaded.includes(slot))
  const canSave = !!decision && !!reason.trim() && (!verify || (reviewed && hasRequiredMedia))

  async function decide(event: FormEvent) {
    event.preventDefault()
    if (!canSave || working.current) return
    const body = JSON.stringify({ version: record.version, decision, reason: reason.trim(), reviewed })
    if (request.current?.body !== body) request.current = { body, key: crypto.randomUUID() }
    working.current = true
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch(path + '/decision', { method: 'POST', headers: {
        'Content-Type': 'application/json', 'Idempotency-Key': request.current.key,
      }, body, signal: AbortSignal.timeout(25_000) })
      if (response.ok && (await response.json()).decision === decision) {
        onSaved(decision === 'approve' ? 'Report published.' : 'Review decision recorded.')
      } else {
        setMessage(response.status === 409 ? 'This case changed. Close it and reopen it before trying again.'
          : 'The decision couldn’t be confirmed. Try again or reopen the case.')
      }
    } catch {
      setMessage('The decision couldn’t be confirmed. Try again or reopen the case.')
    } finally {
      working.current = false
      setBusy(false)
    }
  }

  return <section className="moderation-decision local-review-case">
    <h2>{record.title}</h2>
    <p>{labels[record.kind]}</p>
    <dl>{record.facts.filter(({ text }) => text).map(({ label, text }) => <div key={label}>
      <dt>{label}</dt><dd>{factText(label, text)}</dd>
    </div>)}</dl>
    {record.photos.map((slot, index) => <figure key={slot}>
      <img src={`${path}/photo/${slot}`} alt={record.kind === 'dispute' ? 'Private claim photo' : `Submitted photo ${index + 1}`}
        onLoad={() => setLoaded((slots) => slots.includes(slot) ? slots : [...slots, slot])}
        onError={() => setMessage('A private photo couldn’t be loaded. Approval is unavailable.')} />
      <figcaption>Photo {index + 1} of {record.photos.length}</figcaption>
    </figure>)}
    <form className="moderation-form" onSubmit={decide}>
      <fieldset disabled={busy}>
        <div>
          <label htmlFor="review-decision">Decision</label>
          <select id="review-decision" value={decision} required onChange={(event) => {
            setDecision(event.currentTarget.value as ReviewDecision | '')
            setReviewed(false)
          }}>
            <option value="">Choose a decision</option>
            {record.actions.map((action) => <option key={action} value={action}>{decisions[action]}</option>)}
          </select>
        </div>
        {verify && <label className="local-review-confirm">
          <input type="checkbox" checked={reviewed} onChange={(event) => setReviewed(event.currentTarget.checked)} />
          {decision === 'approve' ? 'I inspected every photo and public field and found no readable tags, private details or unsafe content.'
            : 'I reviewed the evidence. This only resumes verification. Both people must still confirm handover.'}
        </label>}
        <label>Reason<textarea value={reason} required maxLength={600}
          onChange={(event) => setReason(event.currentTarget.value)} /></label>
        <p>Keep personal details out of the reason.</p>
        <button className="account-button" type="submit" disabled={!canSave}>Save decision</button>
      </fieldset>
    </form>
    {message && <p role="status">{message}</p>}
  </section>
}

function Case({ entry, onClose, onSaved }: { entry: ReviewSummary; onClose: () => void; onSaved: (message: string) => void }) {
  const result = useRead<ReviewCase>(casePath(entry))
  return <>
    <button className="account-signout" type="button" onClick={onClose}>Back to queue</button>
    {result.kind === 'available' ? <ReviewForm key={result.value.version} record={result.value} onSaved={onSaved} />
      : <p role="status">{result.kind === 'loading' ? 'Loading case…' : 'This case is unavailable.'}</p>}
  </>
}

export function LocalReviewPage() {
  const [active, setActive] = useState<ReviewSummary | null>(null)
  const [revision, setRevision] = useState(0)
  const [message, setMessage] = useState('')
  const queue = useRead<ReviewSummary[]>(queuePath, revision)
  const refresh = () => { setActive(null); setRevision((value) => value + 1) }
  if (active) return <Case entry={active} onClose={refresh} onSaved={(value) => { setMessage(value); refresh() }} />
  return <div className="local-review-queue">
    <p>Local test cases only.</p>
    {message && <p role="status">{message}</p>}
    {queue.kind === 'available' ? <>
      <button className="account-signout" type="button" onClick={refresh}>Refresh queue</button>
      <ul className="campus-list">
        {queue.value.map((entry) => <li key={`${entry.kind}:${entry.id}`}>
          <button className="account-signout" type="button" onClick={() => { setMessage(''); setActive(entry) }}>
            {labels[entry.kind]} · {entry.title}
          </button>
        </li>)}
      </ul>
      {queue.value.length === 0 && <p>No cases to review.</p>}
    </> : <p role="status">{queue.kind === 'loading' ? 'Loading review queue…' : 'The review queue is unavailable.'}</p>}
  </div>
}
