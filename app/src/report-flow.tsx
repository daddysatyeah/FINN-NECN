import { useEffect, useId, useRef, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import { Link, useSearchParams } from 'react-router'
import { IMAGE_MAX_BYTES } from '../../shared/phase-02'
import type { SessionState } from '../../shared/phase-02'
import { foundPhotoLimit, publicSubmissionFields, reportLimits, reportSlugPattern } from '../../shared/phase-03'
import type { PosterDetails, PosterFormat, ReportKind, ReportReceipt } from '../../shared/phase-03'
import type { MatchInspection, MatchStatus } from '../../shared/phase-04'
import { tagCodePattern, tagFinderApi } from '../../shared/personal-tags'
import { Icon } from './Icon'
import { useDynamicFeedback } from './dynamic-feedback'
import { AvatarReaction } from './avatar-reaction'
import { TurnstileChallenge, useRead } from './phase-02'
import { allowDraftTransfer, discardDraft, draftId, emptyDraft, loadDraft, writeDraft } from './report-drafts'
import type { ReportDraft } from './report-drafts'
import { checkPhotos } from './photo-quality'
import './report-action.css'
import './report-flow.css'

type Heading = RefObject<HTMLHeadingElement | null>
const formats = ['image/jpeg', 'image/png', 'image/webp']
const knownStates = ['pending_review', 'published', 'held', 'rejected', 'withdrawn']

function confirmedReceipt(data: ReportReceipt, kind: ReportKind) {
  if (data.kind !== kind || !knownStates.includes(data.publicationState) || !Number.isFinite(Date.parse(data.createdAt)) ||
    (data.publicationState === 'published' ? !reportSlugPattern.test(data.publicSlug ?? '') : data.publicSlug !== undefined) ||
    (data.linkedComplaint !== undefined && (kind !== 'found' || !reportSlugPattern.test(data.linkedComplaint)))) {
    throw new Error('Unconfirmed receipt')
  }
  return data
}

async function fetchReceipt(draft: Pick<ReportDraft, 'key' | 'kind'>) {
  const response = await fetch(`/api/me/reports/submissions/${draft.key}`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('Unconfirmed receipt')
  return confirmedReceipt(await response.json(), draft.kind)
}

function PhotoThumb({ file, index, remove }: { file: File; index: number; remove: () => void }) {
  const [preview, setPreview] = useState('')
  useEffect(() => {
    const url = URL.createObjectURL(file)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [file])
  return (
    <li>
      {preview && <img src={preview} alt={`Selected photo ${index + 1}`} />}
      <button type="button" className="photo-remove" aria-label={`Remove photo ${index + 1}`} onClick={remove}>×</button>
    </li>
  )
}

function PhotoPicker({ draft, update, setError }: {
  draft: ReportDraft
  update: (patch: Partial<ReportDraft>) => void
  setError: (message: string) => void
}) {
  const camera = useRef<HTMLInputElement>(null)
  const gallery = useRef<HTMLInputElement>(null)
  const found = draft.kind === 'found'
  const max = found ? foundPhotoLimit : 1
  const [quality, setQuality] = useState<{ files: File[]; tips: string[][] | null } | null>(null)
  useEffect(() => {
    if (!draft.photos.length) return
    const controller = new AbortController()
    void checkPhotos(draft.photos, controller.signal)
      .then((tips) => { if (!controller.signal.aborted) setQuality({ files: draft.photos, tips }) })
      .catch(() => { if (!controller.signal.aborted) setQuality({ files: draft.photos, tips: null }) })
    return () => controller.abort()
  }, [draft.photos])
  const tips = quality?.files === draft.photos ? quality.tips : undefined

  function selectPhotos(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? [])
    input.value = ''
    if (!picked.length) return
    if (picked.some((file) => file.size > IMAGE_MAX_BYTES)) return setError('Each photo must be 5 MB or smaller.')
    if (picked.some((file) => !file.size || !formats.includes(file.type))) return setError('Choose a JPEG, PNG or WebP photo.')
    const photos = found ? [...draft.photos, ...picked] : picked
    if (photos.length > max) return setError(found ? 'Choose up to six photos.' : 'Choose one reference photo.')
    setError('')
    update({ photos })
  }

  return (
    <fieldset className="report-photo-picker">
      <legend>{found ? 'Item photos' : 'Reference photo'}
        <small>{found ? `${draft.photos.length} / 6` : 'Optional'}</small>
      </legend>
      <div className="report-photo-actions">
        <button type="button" onClick={() => camera.current?.click()} disabled={found && draft.photos.length === max}>Camera</button>
        <button type="button" onClick={() => gallery.current?.click()} disabled={found && draft.photos.length === max}>Gallery</button>
      </div>
      <input ref={camera} type="file" accept={formats.join(',')} capture="environment" hidden
        onChange={(event) => selectPhotos(event.currentTarget)} />
      <input ref={gallery} type="file" accept={formats.join(',')} multiple={found} hidden
        onChange={(event) => selectPhotos(event.currentTarget)} />
      {found && <p className="report-note">Up to 6 photos · 5 MB each</p>}
      {draft.photos.length > 0 && (
        <ul className="photo-grid">{draft.photos.map((file, index) =>
          <PhotoThumb key={index} file={file} index={index}
            remove={() => update({ photos: draft.photos.filter((_, slot) => slot !== index) })} />)}</ul>
      )}
      {tips?.some((lines) => lines.length) && <ul className="report-photo-tips" aria-label="Photo tips">
        {tips.map((lines, index) => lines.length > 0 && <li key={index}>Photo {index + 1}. {lines.join(' ')}</li>)}
      </ul>}
      {tips === null && <p className="report-note">Photo tips are unavailable. You can still submit the report.</p>}
      {found && draft.photos.length === 1 && <p className="report-note">If useful, add a photo from another side or a close-up of a distinctive detail.</p>}
    </fieldset>
  )
}

function Action({ children, disabled = false }: { children: string; disabled?: boolean }) {
  return <button type="submit" className="report-action" disabled={disabled}>{children}<Icon name="arrow" /></button>
}

function PrivacyPreview({ draft }: { draft: ReportDraft }) {
  const disclosureId = useId()
  const [expanded, setExpanded] = useState(false)
  const { name, description, location, custody } = publicSubmissionFields(draft)
  const fields = [['Item name', name], ['Description', description], [draft.kind === 'found' ? 'Found at' : 'Last seen', location],
    ['Current custody', custody]].filter(([, value]) => value)
  const photoCount = draft.photos.length
  const contents = <>
    <h3>Public if approved</h3>
    {fields.length > 0 && <dl>{fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
    {photoCount > 0 && draft.photoConsent && <p>{photoCount} {photoCount === 1 ? 'photo' : 'photos'} after review.</p>}
    {!fields.length && !(photoCount && draft.photoConsent) && <p>No public fields selected yet.</p>}
    <h3>Private</h3>
    <ul>
      <li>Account details, including your name, email and roll number.</li>
      {photoCount > 0 && !draft.photoConsent && <li>Photos without sharing permission.</li>}
      {draft.privateDetail.trim() && <li>Your hidden identifying detail or expected answer.</li>}
      {draft.challengePrompt?.trim() && <li>The question is shown only in the signed-in claim flow. Responses are shared with the finder for review.</li>}
      {draft.linkedComplaint && <li>The link between this report and the missing complaint.</li>}
      {draft.tagCode && <li>The FINN Tag and its link to this report. The tag owner may receive a private notice after publication.</li>}
    </ul>
  </>
  if (draft.kind === 'lost') return <div className="lost-privacy">
    <div className="lost-privacy-line">
      <Icon name="lock" /><p>Personal details stay private.</p>
      <button className="lost-privacy-info" type="button" aria-label="Report privacy details"
        aria-expanded={expanded} aria-controls={disclosureId} onClick={() => setExpanded(!expanded)}>
        <Icon name="info" />
      </button>
    </div>
    <div id={disclosureId} className="privacy-preview" hidden={!expanded}>
      {contents}
      <p>Leave names, home addresses and contact details out of the public fields.</p>
    </div>
  </div>
  return <section className="report-summary privacy-preview" aria-label="Privacy preview">
    <h2>Privacy preview</h2>
    {contents}
  </section>
}

function reportError(code: string) {
  if (code === 'account_restricted') return 'Reporting is temporarily restricted for your account.'
  if (code === 'report_content_not_allowed') return 'This content wasn’t accepted as a lost or found report.'
  if (code === 'payload_too_large') return 'Each photo must be 5 MB or smaller.'
  if (code === 'invalid_image' || code === 'unsupported_image_type') return 'Choose a valid JPEG, PNG or WebP photo.'
  if (code === 'invalid_lost_report') return 'Add an item name or a reference photo.'
  if (code === 'invalid_found_report') return 'Add the item name, photos, found location and current custody.'
  if (code === 'invalid_linked_complaint') return 'This complaint is unavailable for linking. You can start a standalone Found report.'
  if (code === 'invalid_tag') return 'This FINN Tag can’t be used. You can start a standalone Found report.'
  if (code === 'tag_report_duplicate') return 'You already reported this tag recently. Check My Reports for its status.'
  if (code === 'tag_report_busy') return 'This tag has received several reports today. You can start a standalone Found report.'
  if (code === 'invalid_ownership_challenge') return 'Add a private answer and keep it out of the question and public fields.'
  if (code === 'challenge_invalid') return 'Complete verification again.'
  if (code === 'sign_in_required' || code === 'report_write_unavailable') return 'Sign in and complete your profile to submit.'
  if (code === 'submission_conflict') return 'This submission already exists. Retry to recover its status.'
  if (code === 'private_upload_unavailable') return 'Your photos could not be uploaded. Try again.'
  if (code === 'rate_limited') return 'Too many attempts. Try again later.'
  return 'The save could not be confirmed. Try again.'
}

function ReportEditor({ initial, scope, session, heading }: {
  initial: ReportDraft
  scope: string
  session: SessionState
  heading: Heading
}) {
  const feedback = useDynamicFeedback()
  const [draft, setDraft] = useState(initial)
  const [receipt, setReceipt] = useState<ReportReceipt | null>(null)
  const [error, setError] = useState('')
  const [moderationLink, showModerationLink] = useState(false)
  const [needsAuth, setNeedsAuth] = useState(false)
  const [busy, setBusy] = useState(initial.attempted)
  const [token, setToken] = useState<string | null>(null)
  const [widget, setWidget] = useState(0)
  const sending = useRef(false)
  const draftKey = `${scope}:${draftId(initial.kind, initial)}`
  const found = draft.kind === 'found'
  const stepOne = draft.step === 1
  const member = session.kind === 'member' ? session : null
  const canSubmit = !!member?.profile

  useEffect(() => {
    if (!initial.attempted || session.kind !== 'member') {
      setBusy(false)
      return
    }
    let active = true
    void fetchReceipt(initial).then((result) => {
      if (!active) return
      if (result) {
        setReceipt(result)
        const pointer = { ...emptyDraft(initial.kind, initial), key: initial.key, attempted: true }
        setDraft(pointer)
        void writeDraft(draftKey, pointer)
      } else {
        const retry = { ...initial, attempted: false }
        setDraft(retry)
        void writeDraft(draftKey, retry)
      }
    }).catch(() => {
      if (active) setError('The save could not be confirmed. Try again.')
    }).finally(() => {
      if (active) setBusy(false)
    })
    return () => { active = false }
  }, [initial, session.kind, draftKey])

  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [draft.step, receipt, heading])

  function update(patch: Partial<ReportDraft>) {
    const next = { ...draft, ...patch }
    if (patch.photos) delete next.photoConsent
    setDraft(next)
    void writeDraft(draftKey, next)
  }

  function saved(result: ReportReceipt) {
    setReceipt(result)
    if (result.kind === 'lost') {
      if (result.publicationState === 'published') feedback('complaint')
      if (result.publicationState === 'held' || result.publicationState === 'pending_review') feedback('review')
    }
    const pointer = { ...emptyDraft(draft.kind, draft), key: draft.key, attempted: true }
    setDraft(pointer)
    void writeDraft(draftKey, pointer)
  }

  function reset() {
    const next = emptyDraft(draft.kind, draft)
    setReceipt(null)
    setDraft(next)
    setError('')
    showModerationLink(false)
    void writeDraft(draftKey, next)
  }

  async function discard() {
    setBusy(true)
    const removed = await discardDraft(draftKey)
    setBusy(false)
    if (removed) {
      setDraft(emptyDraft(draft.kind, draft))
      setError('')
      showModerationLink(false)
      setNeedsAuth(false)
    } else {
      setError('This browser couldn’t confirm that the draft was cleared.')
    }
  }

  async function advance(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    showModerationLink(false)
    if (stepOne) {
      if (found && (!draft.name.trim() || !draft.photos.length)) return setError('Add an item name and at least one photo.')
      if (!found && !draft.name.trim() && !draft.photos.length) return setError('Add an item name or a reference photo.')
      update({ step: 2 })
      return
    }
    if (!canSubmit) { setNeedsAuth(true); return }
    if (sending.current) return
    sending.current = true
    setBusy(true)
    try {
      if (draft.attempted) {
        const existing = await fetchReceipt(draft)
        if (existing) { saved(existing); return }
      }
      if (!token) { setError('Complete verification to submit.'); return }
      const submitted = { ...draft, attempted: true }
      setDraft(submitted)
      await writeDraft(draftKey, submitted)
      const form = new FormData()
      const { kind, name, description, location, custody, privateDetail, photoConsent, linkedComplaint, tagCode, challengePrompt } = draft
      form.set('report', JSON.stringify({ kind, name, description, location, custody, privateDetail, photoConsent, linkedComplaint, tagCode,
        challengePrompt: challengePrompt?.trim() || undefined }))
      for (const photo of draft.photos) form.append('photo', photo)
      const response = await fetch('/api/reports', {
        method: 'POST', headers: { 'Idempotency-Key': draft.key, 'X-Finn-Turnstile': token }, body: form,
        signal: AbortSignal.timeout(60_000),
      })
      const data = await response.json()
      if (!response.ok) {
        if (data.error === 'challenge_invalid') {
          const retry = { ...submitted, attempted: false }
          setDraft(retry)
          await writeDraft(draftKey, retry)
        }
        if (response.status === 401) setNeedsAuth(true)
        showModerationLink(data.error === 'account_restricted' || data.error === 'report_content_not_allowed')
        setError(reportError(data.error))
        return
      }
      saved(confirmedReceipt(data, draft.kind))
    } catch {
      setError(navigator.onLine ? 'The save could not be confirmed. Try again.' : 'You’re offline. Your draft is still here.')
    } finally {
      sending.current = false
      setBusy(false)
      setToken(null)
      setWidget((value) => value + 1)
    }
  }

  if (receipt) return <ReportResult receipt={receipt} submissionKey={draft.key} heading={heading} reset={reset} onRefresh={setReceipt} />

  const titleLines = stepOne ? ['What did', found ? 'you find?' : 'you lose?']
    : found ? ['Where is', 'the item?'] : ['Last seen.']
  const contextQuery = draft.tagCode ? `?tag=${draft.tagCode}` : draft.linkedComplaint ? `?complaint=${draft.linkedComplaint}` : ''
  return (
    <div className="report-page">
      {stepOne ? <Link to="/" className="report-back" aria-label="Back"><Icon name="back" /></Link>
        : <button type="button" className="report-back" aria-label="Back" disabled={busy}
          onClick={() => { setError(''); showModerationLink(false); setNeedsAuth(false); update({ step: 1 }) }}><Icon name="back" /></button>}
      <div className={stepOne ? 'report-progress' : 'report-progress complete'} role="progressbar" aria-label="Report progress"
        aria-valuenow={draft.step} aria-valuemin={0} aria-valuemax={2}><span /></div>
      <div className="report-columns">
        <header>
          <span className="report-step">0{draft.step} / 02</span>
          <h1 ref={heading} tabIndex={-1}>
            {titleLines[0]}{titleLines[1] && <>{' '}<br />{titleLines[1]}</>}
          </h1>
        </header>
        <form className="report-form" onSubmit={advance}>
          {draft.linkedComplaint && <p className="report-note">Linked to <Link to={`/reports/${draft.linkedComplaint}`}>a missing complaint</Link>.
            {' '}<Link to="/found">Start a standalone report</Link></p>}
          {draft.tagCode && <p className="report-note">Linked privately to a FINN Tag. {stepOne && 'Cover the tag and any other readable codes before taking photos. '}
            <Link to="/found">Start a standalone report</Link></p>}
          <fieldset disabled={busy} key={draft.step} className="report-fields">
            {stepOne ? <>
              {found && <PhotoPicker draft={draft} update={update} setError={setError} />}
              <label>Item name<input name="name" placeholder="e.g. Calculator" value={draft.name}
                onChange={(event) => update({ name: event.currentTarget.value })} maxLength={reportLimits.name}
                aria-required={found || !draft.photos.length} required={found} /></label>
              <label>{found ? 'Item details' : 'Describe your item'} <small>Optional</small>
                <textarea name="description" placeholder="Colour, brand, shape or identifying details" value={draft.description}
                  onChange={(event) => update({ description: event.currentTarget.value })} maxLength={reportLimits.description} />
              </label>
              {!found && <PhotoPicker draft={draft} update={update} setError={setError} />}
            </> : <>
              <label>{found ? 'Where did you find it?' : 'Where did you last see it?'} {!found && <small>Optional</small>}
                <input name="location" placeholder="Type location" value={draft.location}
                  onChange={(event) => update({ location: event.currentTarget.value })} maxLength={reportLimits.location} required={found} />
              </label>
              {found && <>
                <label>Currently kept at<input name="custody" placeholder="Type collection location" value={draft.custody}
                  onChange={(event) => update({ custody: event.currentTarget.value })} maxLength={reportLimits.custody} required /></label>
                <label>Private identifying detail <small>Optional</small>
                  <textarea name="privateDetail" placeholder="Something only the owner would know" value={draft.privateDetail}
                    onChange={(event) => update({ privateDetail: event.currentTarget.value })} maxLength={reportLimits.privateDetail} />
                </label>
                <p className="report-note">Not visible to other students.</p>
                <label>Ownership question <small>Optional</small>
                  <input value={draft.challengePrompt ?? ''} maxLength={240}
                    onChange={(event) => update({ challengePrompt: event.currentTarget.value })}
                    placeholder="Ask about a detail only the owner would know" />
                </label>
                {draft.challengePrompt?.trim() && <p className="report-note">Enter the expected answer in the private identifying detail above.</p>}
              </>}
              {found && <p className="report-note">The item details and location may be public after publication. Leave out names, home addresses and contact details.</p>}
              {draft.photos.length > 0 && <label className="report-consent">
                <input type="checkbox" checked={draft.photoConsent === true}
                  onChange={(event) => update({ photoConsent: event.currentTarget.checked ? true : undefined })} />
                I agree to share these photos if approved. I’ve removed people, IDs and other private details.
              </label>}
              <PrivacyPreview draft={draft} />
              {canSubmit && member && <TurnstileChallenge action="report" key={widget} siteKey={member.turnstileSiteKey} onToken={setToken} />}
            </>}
          </fieldset>
          {error && <p role="alert" className="report-error">{error}</p>}
          {moderationLink && <Link className="report-auth" to="/moderation">Moderation and appeals</Link>}
          {needsAuth && !stepOne && (
            <>
              {!member && <p className="report-note">Continuing with Google moves this draft to the account you sign in with in this tab.</p>}
              <Link className="report-auth" to={`/profile?next=${encodeURIComponent('/' + draft.kind + contextQuery)}`}
                onClick={(event) => {
                  if (!member && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) allowDraftTransfer(draft)
                }}>
                {member ? 'Complete profile' : 'Continue with Google'}
              </Link>
            </>
          )}
          {busy && <p role="status">Checking submission…</p>}
          <Action disabled={busy || (!stepOne && canSubmit && !token && !draft.attempted)}>
            {stepOne ? 'Continue' : found ? 'Report item' : 'Register complaint'}
          </Action>
        </form>
        {(draft.step === 2 || draft.name || draft.description || draft.photos.length > 0) && <details className="report-note">
          <summary>Discard draft</summary>
          <p>This clears the draft on this device. A report already saved in FINN remains in My Reports.</p>
          <button type="button" className="account-button" disabled={busy} onClick={() => void discard()}>Clear draft from this device</button>
        </details>}
      </div>
    </div>
  )
}

function Poster({ slug }: { slug: string }) {
  const feedback = useDynamicFeedback()
  const [format, setFormat] = useState<PosterFormat>('story')
  const [attempt, setAttempt] = useState(0)
  const [poster, setPoster] = useState<{ blob: Blob; view: string; link: string; format: PosterFormat } | null>(null)
  const [error, setError] = useState(false)
  const [message, setMessage] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    let view = ''
    let bitmap: ImageBitmap | null = null
    setError(false)
    setPoster(null)
    setMessage('')
    void (async () => {
      try {
        const [response, { makePoster }] = await Promise.all([
          fetch(`/api/public/reports/${slug}/poster`, { signal: controller.signal }),
          import('./poster'),
        ])
        if (!response.ok) throw new Error()
        const details: PosterDetails = await response.json()
        const publicUrl = new URL(details.publicUrl)
        if (publicUrl.origin !== window.location.origin || publicUrl.pathname !== `/reports/${slug}`) throw new Error()
        if (details.photoPath) {
          if (details.photoPath !== `/api/public/reports/${slug}/photo`) throw new Error()
          const imageResponse = await fetch(details.photoPath, { signal: controller.signal })
          if (!imageResponse.ok) throw new Error()
          bitmap = await createImageBitmap(await imageResponse.blob())
        }
        const blob = await makePoster(details, format, bitmap)
        if (!controller.signal.aborted) {
          view = URL.createObjectURL(blob)
          setPoster({ blob, view, link: publicUrl.href, format })
        }
      } catch {
        if (!controller.signal.aborted) setError(true)
      } finally {
        bitmap?.close()
      }
    })()
    return () => { controller.abort(); if (view) URL.revokeObjectURL(view) }
  }, [slug, format, attempt])

  async function share() {
    if (!poster) return
    const file = new File([poster.blob], `FINN-missing-${poster.format}.png`, { type: 'image/png' })
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: 'FINN missing-item poster' })
        feedback('shared')
        return
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return
      }
    }
    setMessage('Download the poster and copy the public link to share.')
  }

  async function copy() {
    if (!poster) return
    try {
      await navigator.clipboard.writeText(poster.link)
      setMessage('Public link copied.')
      feedback('copied')
    } catch {
      setMessage('Open the public link to copy it from your address bar.')
    }
  }

  return (
    <div className="poster-section">
      <fieldset className="poster-formats">
        <legend className="report-sr-only">Poster format</legend>
        <label><input type="radio" name="poster-format" checked={format === 'story'} onChange={() => setFormat('story')} />Story 9:16</label>
        <label><input type="radio" name="poster-format" checked={format === 'post'} onChange={() => setFormat('post')} />Post 4:5</label>
      </fieldset>
      {poster && poster.format === format ? <>
        <img className="poster-preview" src={poster.view} alt="Missing-item poster" width={1080}
          height={format === 'story' ? 1920 : 1350} decoding="async" />
        <h2>Share this in your groups.</h2>
        <div className="poster-actions">
          <button type="button" className="report-action" onClick={share}>Share poster<Icon name="arrow" /></button>
          <a className="report-download" href={poster.view} download={`FINN-missing-${format}.png`} aria-label="Download poster">↓</a>
        </div>
        <div className="report-result-links"><a href={poster.link}>Open public complaint</a><button type="button" onClick={copy}>Copy link</button></div>
      </> : error ? <p role="status">Poster is unavailable. <button type="button" onClick={() => setAttempt((value) => value + 1)}>Try again</button></p>
        : <div className="poster-wait" data-format={format}><p role="status">Preparing poster…</p></div>}
      {message && <p role="status">{message}</p>}
    </div>
  )
}

function ReportMatches({ submissionKey }: { submissionKey: string }) {
  const [refresh, setRefresh] = useState(0)
  const read = useRead<MatchStatus>(`/api/me/reports/submissions/${submissionKey}/matches`, refresh)
  if (read.kind !== 'available' && !refresh) return null
  const { state, mode, items } = read.kind === 'available' ? read.value : { state: 'unavailable', mode: 'none', items: [] }
  const review = mode === 'semantic-review'
  return (
    <section className="report-matches" aria-label="Matching">
      {read.kind === 'loading' ? <p role="status">Checking for possible matches…</p>
        : read.kind === 'unavailable' ? <p role="status">Matching is unavailable.</p>
        : state === 'unavailable' ? <p>Image matching is unavailable.</p>
        : state === 'pending' ? <p>Checking for possible matches…</p>
        : !items.length ? <p>No possible matches yet.</p> : null}
      {mode === 'text-only' && !items.length && <p>No text-only matches yet.</p>}
      {items.length > 0 && <>
        <h2>{mode === 'text-only' ? 'Text-only matches' : 'Possible matches'}</h2>
        {review && <p>Based on your description. Review the found reports to see if one could be yours.</p>}
        <ul>
          {items.map(({ slug, name, evidence }) => (
            <li key={slug}>
              <Link to={`/reports/${slug}`}>{name}</Link>
              {evidence.map((line) => <p key={line}>{line}</p>)}
              {mode !== 'text-only' && <MatchTools submissionKey={submissionKey} slug={slug} />}
            </li>
          ))}
        </ul>
        <p>Confirm ownership separately.</p>
      </>}
      {(refresh > 0 || mode !== 'none') && <div className="report-result-links">
        <button type="button" aria-disabled={read.kind === 'loading'} onClick={() => {
          if (read.kind !== 'loading') setRefresh((value) => value + 1)
        }}>Refresh matches</button>
      </div>}
    </section>
  )
}

function ComparisonPhoto({ title, item }: { title: string; item: MatchInspection['lost'] }) {
  const [failed, setFailed] = useState(false)
  return <figure>
    <figcaption>{title}{item.name ? ` · ${item.name}` : ''}</figcaption>
    {item.photo && !failed ? <img src={item.photo} alt={`${title} photo`} onError={() => setFailed(true)} />
      : <p>No approved photo available.</p>}
  </figure>
}

function MatchDetails({ path, compare }: { path: string; compare: boolean }) {
  const detail = useRead<MatchInspection>(path)
  if (detail.kind !== 'available') return <p role="status">{detail.kind === 'loading' ? 'Loading comparison…' : 'This comparison is no longer available.'}</p>
  const { lost, found, evidence, differences } = detail.value
  return <section className="match-detail" aria-label="Match inspector">
    {compare && <div className="match-photos">
      <ComparisonPhoto title="Your missing item" item={lost} />
      <ComparisonPhoto title="Found item" item={found} />
    </div>}
    {evidence.length > 0 ? <ul>{evidence.map((line) => <li key={line}>{line}</li>)}</ul> : <p>No supporting features were recorded.</p>}
    <h3>Differences</h3>
    {differences.length ? <ul>{differences.map((line) => <li key={line}>{line}</li>)}</ul>
      : <p>No conflicts were detected in the available features. Some details may be unknown.</p>}
  </section>
}

function MatchTools({ submissionKey, slug }: { submissionKey: string; slug: string }) {
  const [open, setOpen] = useState<'why' | 'compare' | null>(null)
  const toggle = (mode: 'why' | 'compare') => setOpen(open === mode ? null : mode)
  return <>
    <div className="report-result-links">
      <button type="button" aria-expanded={open === 'why'} onClick={() => toggle('why')}>Why this match?</button>
      <button type="button" aria-expanded={open === 'compare'} onClick={() => toggle('compare')}>Compare items</button>
    </div>
    {open && <MatchDetails path={`/api/me/reports/submissions/${submissionKey}/matches/${slug}`} compare={open === 'compare'} />}
  </>
}

function ReportResult({ receipt, submissionKey, heading, reset, onRefresh }: {
  receipt: ReportReceipt
  submissionKey: string
  heading: Heading
  reset: () => void
  onRefresh: (receipt: ReportReceipt) => void
}) {
  const feedback = useDynamicFeedback()
  const { kind, publicationState, publicSlug } = receipt
  const held = publicationState === 'held' || publicationState === 'pending_review'
  const published = publicationState === 'published'
  const found = kind === 'found'
  const [checking, setChecking] = useState(false)
  const [status, setStatus] = useState('')

  useEffect(() => {
    if (published) window.dispatchEvent(new CustomEvent('finn:report-published', { detail: { kind } }))
  }, [kind, published])

  async function refresh() {
    setChecking(true)
    setStatus('')
    try {
      const current = await fetchReceipt({ key: submissionKey, kind })
      if (!current) throw new Error()
      onRefresh(current)
      if (kind === 'lost' && !published && current.publicationState === 'published') feedback('complaint')
      if (current.publicationState === publicationState) setStatus('Review status has not changed.')
    } catch {
      setStatus('Review status is unavailable. Try again.')
    } finally {
      setChecking(false)
    }
  }

  return (
    <div className="report-result">
      <Link to="/" className="report-back" aria-label="Back"><Icon name="back" /></Link>
      {(published || (found && held)) && <span className="report-tick" aria-hidden="true">✓</span>}
      {found && (published || held) ? <>
        <h1 ref={heading} tabIndex={-1}>Thank you.</h1>
        <p className={published ? 'report-confirmed' : undefined}>{published ? 'Item reported' : 'Item submitted. Under review.'}</p>
        <AvatarReaction />
        <Link className="report-action" to="/found-items">View found items<Icon name="arrow" /></Link>
        <Link className="report-action report-action-outline" to="/">Back to home<Icon name="arrow" /></Link>
      </> : published && publicSlug ? <>
        <h1 ref={heading} tabIndex={-1}>Complaint registered.</h1>
        <Poster slug={publicSlug} />
        <ReportMatches submissionKey={submissionKey} />
      </> : (
        <h1 ref={heading} tabIndex={-1}>{held ? 'Complaint submitted. Under review.'
          : publicationState === 'withdrawn' ? 'Report withdrawn.' : 'Report was not published.'}</h1>
      )}
      <div className="report-result-links">
        {receipt.linkedComplaint && <Link to={`/reports/${receipt.linkedComplaint}`}>Open linked complaint</Link>}
        {held && <p>Your report stays private during review.</p>}
        {(held || publicationState === 'rejected') && <>
          <Link to="/moderation">View review status</Link>
          <button type="button" onClick={() => void refresh()} disabled={checking}>{checking ? 'Checking…' : 'Refresh review status'}</button>
          {status && <p role="status">{status}</p>}
        </>}
        {published && <Link to="/my-reports">My Reports</Link>}
        {!found && <Link to="/">Back to home</Link>}
        <button type="button" onClick={reset}>Report another item</button>
      </div>
    </div>
  )
}

type DraftAccessProps = { kind: ReportKind; session: SessionState; heading: Heading; linked?: string; tagCode?: string }

function DraftAccess({ kind, session, heading, linked, tagCode }: DraftAccessProps) {
  const scope = session.kind === 'member' ? session.draftScope : 'guest'
  const [draft, setDraft] = useState<ReportDraft | null>(null)
  useEffect(() => {
    let active = true
    void loadDraft(scope, kind, { linkedComplaint: linked, tagCode }).then((initial) => { if (active) setDraft(initial) })
    return () => { active = false }
  }, [scope, kind, linked, tagCode])
  return draft ? <ReportEditor initial={draft} scope={scope} session={session} heading={heading} />
    : <p role="status">Loading draft…</p>
}

function TaggedDraftAccess(props: DraftAccessProps & { tagCode: string }) {
  const state = useRead<{ active: boolean }>(tagFinderApi + props.tagCode)
  if (state.kind === 'loading') return <p role="status">Checking FINN Tag…</p>
  if (state.kind === 'available' && state.value.active) return <DraftAccess {...props} />
  return <div className="report-page"><h1 ref={props.heading} tabIndex={-1}>FINN Tag unavailable</h1>
    <Link to="/found">Start a standalone report</Link></div>
}

export function ReportAccess({ kind, title, unavailable, heading }: {
  kind: ReportKind; title: string; unavailable: string; heading: Heading
}) {
  const result = useRead<SessionState>('/api/session')
  const [params] = useSearchParams()
  const linked = kind === 'found' ? params.get('complaint') ?? undefined : undefined
  const tagCode = params.get('tag') ?? undefined
  if (tagCode !== undefined && (kind !== 'found' || !!linked || params.has('complaint') || !tagCodePattern.test(tagCode) || params.getAll('tag').length !== 1)) {
    return <div className="report-page"><h1 ref={heading} tabIndex={-1}>FINN Tag unavailable</h1><Link to="/found">Start a standalone report</Link></div>
  }
  if (linked !== undefined && (!reportSlugPattern.test(linked) || params.getAll('complaint').length !== 1)) {
    return <div className="report-page"><h1>Complaint link unavailable</h1><Link to="/found">Start a standalone report</Link></div>
  }
  if (result.kind === 'available') return tagCode
    ? <TaggedDraftAccess key={tagCode} kind={kind} session={result.value} heading={heading} tagCode={tagCode} />
    : <DraftAccess key={linked ?? kind} kind={kind} session={result.value} heading={heading} linked={linked} />
  return (
    <div className="destination destination-content report-unavailable">
      <h1 ref={heading} tabIndex={-1}>{title}</h1>
      <p>{result.kind === 'loading' ? 'Loading report…' : unavailable}</p>
      <Link className="back-link" to="/"><Icon name="back" />Back to home</Link>
    </div>
  )
}
