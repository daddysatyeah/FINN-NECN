import { lazy, Suspense, useEffect, useState } from 'react'
import type { FormEvent, RefObject } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { PublicReport } from '../../shared/phase-02'
import type { GalleryPage, Journey } from '../../shared/phase-05'
import { recoveryDurationLabel } from '../../shared/phase-05'
import { Icon } from './Icon'
import { useRead } from './phase-02'
import { RecoveryActions } from './recovery-flow'
import './report-action.css'
import './found-gallery.css'

type Heading = RefObject<HTMLHeadingElement | null>
const DemoGallery = lazy(() => import('./gallery-demo').then(module => ({ default: module.DemoGallery })))
export function FoundGallery(props: { unavailable: string; heading: Heading }) {
  const [params] = useSearchParams()
  return params.get('demo') === '1'
    ? <Suspense fallback={<p role="status">Loading sample items…</p>}><DemoGallery heading={props.heading} /></Suspense>
    : <LiveGallery {...props} />
}
const imagePath = (slug: string, ordinal: number) => `/api/public/reports/${slug}/photo-${ordinal}`
const eventLabels = { initial_custody: 'Finder reported custody', custody_reviewed: 'Custody updated by finder', recovered: 'Returned' }

function ItemPhoto({ src, alt, preview, loading = false }: {
  src: string | null; alt: string; preview?: string; loading?: boolean
}) {
  const [initial, setInitial] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [full, setFull] = useState<'loading' | 'ready' | 'failed'>('loading')
  const showOriginal = !!preview && initial !== 'loading' && full !== 'failed'
  return <div className="item-photo">
    {loading ? <span role="status">Loading photos…</span> : !src ? <span>Photo unavailable</span> : <>
      {initial !== 'failed' && full !== 'ready' && <img src={preview ?? src} alt={alt}
        loading={preview ? 'eager' : 'lazy'} decoding="async" fetchPriority={preview ? 'high' : 'auto'}
        onLoad={() => { if (preview) setInitial('ready') }} onError={() => setInitial('failed')} />}
      {showOriginal && <img className="detail-photo-original" src={src} alt={full === 'ready' ? alt : ''}
        aria-hidden={full !== 'ready'} decoding="async" fetchPriority={initial === 'failed' ? 'high' : 'low'}
        onLoad={() => setFull('ready')} onError={() => setFull('failed')} />}
      {initial === 'failed' && !showOriginal && <span>Photo unavailable</span>}
    </>}
  </div>
}

function LiveGallery({ unavailable, heading }: { unavailable: string; heading: Heading }) {
  const [params, change] = useSearchParams()
  const filters = new URLSearchParams()
  const q = params.get('q') ?? ''
  const sort = params.get('sort') === 'oldest' ? 'oldest' : 'newest'
  if (q) filters.set('q', q)
  if (sort === 'oldest') filters.set('sort', sort)
  const cursor = params.get('cursor')
  if (cursor) filters.set('cursor', cursor)
  const query = filters.toString()
  const [retry, setRetry] = useState(0)
  const result = useRead<GalleryPage>(`/api/found/gallery${query ? '?' + query : ''}`, retry)
  const [showPhotoState, setPhotoState] = useState(false)

  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') setRetry((value) => value + 1) }
    window.addEventListener('finn:report-published', refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('finn:report-published', refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = String(new FormData(event.currentTarget).get('q') ?? '').trim()
    filters.delete('cursor')
    if (text) filters.set('q', text)
    else filters.delete('q')
    change(filters)
  }

  return <div className="item-page">
    <Link className="item-back" to="/" aria-label="Back to home"><Icon name="back" /></Link>
    <h1 ref={heading} tabIndex={-1}>Found items</h1>
    <Link className="item-text-button" to="?demo=1">View sample items</Link>
    {result.kind !== 'unavailable' && <>
      <form className="gallery-search" role="search" onSubmit={search}>
        <input key={q} type="search" name="q" aria-label="Search found items" placeholder="Search items" defaultValue={q} maxLength={100} />
        <button type="submit" aria-label="Search"><Icon name="browse" /></button>
        <button type="button" aria-label="Search by photo" aria-expanded={showPhotoState} aria-controls="gallery-photo-search-status" onClick={() => setPhotoState((value) => !value)}>
          <Icon name="camera" />
        </button>
      </form>
      <p id="gallery-photo-search-status" role="status" hidden={!showPhotoState}>{showPhotoState ? 'Photo search is unavailable. You can search by text.' : ''}</p>
      <div className="gallery-options">
        <span aria-live="polite">{result.kind === 'available' ? `${result.value.total} ${result.value.total === 1 ? 'item' : 'items'}` : ''}</span>
        <select aria-label="Sort" value={sort} onChange={(event) => {
          filters.delete('cursor')
          if (event.target.value === 'oldest') filters.set('sort', 'oldest')
          else filters.delete('sort')
          change(filters)
        }}><option value="newest">Recently found</option><option value="oldest">Oldest first</option></select>
      </div>
    </>}
    {result.kind === 'loading' ? <p role="status">Loading items…</p>
      : result.kind === 'unavailable' ? <p role="status">{unavailable}{' '}
        <button className="item-text-button" onClick={() => {
          if (cursor) { filters.delete('cursor'); change(filters) }
          else setRetry((value) => value + 1)
        }}>Try again</button></p>
        : !result.value.items.length ? <p role="status">{q ? 'No items match your search.' : 'No items yet.'}</p>
          : <>
            <ul className="found-grid">
              {result.value.items.map((item) => <li key={item.slug}>
                <Link to={`/reports/${item.slug}`}>
                  <ItemPhoto key={`${item.slug}:${item.photoOrdinal}`} src={item.photoOrdinal === null ? null : imagePath(item.slug, item.photoOrdinal) + '?size=thumb'} alt="" />
                  <strong>{item.name}</strong><span>{item.custody}</span>
                </Link>
              </li>)}
            </ul>
            {result.value.nextCursor && <Link className="back-link" to={`?${new URLSearchParams({ ...Object.fromEntries(filters), cursor: result.value.nextCursor })}`}>More items</Link>}
          </>}
  </div>
}

function FoundDetail({ report, heading, reload }: { report: PublicReport; heading: Heading; reload: () => void }) {
  const [revision, setRevision] = useState(0)
  const journey = useRead<Journey>(`/api/public/reports/${report.slug}/journey`, revision)
  const [selected, setSelected] = useState<number | null>(null)
  const photos = journey.kind === 'available' ? journey.value.photos : []
  const active = selected !== null && photos.includes(selected) ? selected : photos[0]
  return <>
    <div className="found-detail">
      <div className="detail-visual">
        <ItemPhoto key={`${report.slug}:${active}`} loading={journey.kind === 'loading'}
          src={active === undefined ? null : imagePath(report.slug, active)}
          preview={active === undefined ? undefined : imagePath(report.slug, active) + '?size=thumb'}
          alt={report.name ?? 'Found item'} />
        {photos.length > 1 && <div className="photo-options" role="group" aria-label="Item photos">
          {photos.map((ordinal, index) => <button key={ordinal} type="button" aria-label={`Photo ${index + 1}`}
            aria-pressed={ordinal === active} onClick={() => setSelected(ordinal)}>{index + 1}</button>)}
        </div>}
      </div>
      <div>
        <h1 ref={heading} tabIndex={-1}>{report.name ?? 'Item details'}</h1>
        {report.recoveryState === 'recovered' && <p className="report-confirmed">Recovered</p>}
        {report.recoverySeconds !== undefined && <p>Time from Found report to return · {recoveryDurationLabel(report.recoverySeconds)}</p>}
        {report.recoveryState === 'reserved' && <p>Handover pending</p>}
        {report.description && <p>{report.description}</p>}
        {report.custody && <p className="custody-summary">
          {report.recoveryState === 'recovered' ? 'Last recorded custody' : 'Currently kept at'}{' '}<strong>{report.custody}</strong>
        </p>}
        <h2>Item journey</h2>
        {report.location && <p>Found at {report.location}</p>}
        {journey.kind === 'available' && journey.value.events.length > 0 && <ol className="item-journey">
          {journey.value.events.map((event, index) => <li key={index}>
            <strong>{eventLabels[event.type]}</strong>
            {event.location && <span>{event.location}</span>}
            <time dateTime={event.at}>{new Date(event.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time>
          </li>)}
        </ol>}
        {journey.kind === 'unavailable' && <p role="status">Item journey is unavailable.</p>}
      </div>
    </div>
    {import.meta.env.MODE === 'seminar' ? <p>Claims and custody updates are unavailable in this showcase.</p>
      : <RecoveryActions report={report} refreshItem={() => { reload(); setRevision((value) => value + 1) }} />}
  </>
}

export function PublicItem({ slug, heading }: { slug: string; heading: Heading }) {
  const [revision, setRevision] = useState(0)
  const result = useRead<PublicReport>(`/api/public/reports/${slug}`, revision, true)
  const report = result.kind === 'available' ? result.value : null
  return <div className="item-page">
    <Link className="item-back" to={report?.kind === 'lost' ? '/' : '/found-items'} aria-label="Back"><Icon name="back" /></Link>
    {!report ? <><h1 ref={heading} tabIndex={-1}>Item details</h1>
      <p role="status">{result.kind === 'loading' ? 'Loading item…' : 'This item is unavailable.'}</p></>
      : report.kind === 'found' ? <FoundDetail report={report} heading={heading} reload={() => setRevision((value) => value + 1)} />
        : <div className="public-lost">
          <h1 ref={heading} tabIndex={-1}>{report.name ?? 'Missing item'}</h1>
          {report.recoveryState === 'recovered' ? <p className="report-confirmed">Recovered</p>
            : report.recoveryState === 'closed' ? <p>Complaint closed</p> : <p>Missing</p>}
          {report.description && <p>{report.description}</p>}
          {report.location && <p>Last seen {report.location}</p>}
          {report.recoverySeconds !== undefined && <p>Time from Found report to return · {recoveryDurationLabel(report.recoverySeconds)}</p>}
          {report.recoveryState === 'open' && <Link className="report-action" to={`/found?complaint=${report.slug}`}>I found this</Link>}
        </div>}
  </div>
}
