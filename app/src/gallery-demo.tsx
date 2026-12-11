import type { FormEvent, RefObject } from 'react'
import { Link, useSearchParams } from 'react-router'
import items from './gallery-demo-assets/items.json'
import { Icon } from './Icon'

// These static examples never enter report APIs, claims, notifications or impact totals.

export function DemoGallery({ heading }: { heading: RefObject<HTMLHeadingElement | null> }) {
  const [params, change] = useSearchParams()
  const q = params.get('q') ?? ''
  const oldest = params.get('sort') === 'oldest'
  const matches = items.filter(item => `${item.name} ${item.description} ${item.location}`.toLowerCase().includes(q.toLowerCase().trim()))
  const visible = oldest ? [...matches].reverse() : matches
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = new URLSearchParams(params)
    next.set('q', String(new FormData(event.currentTarget).get('q') ?? '').trim())
    change(next)
  }
  return <div className="item-page">
    <Link className="item-back" to="/" aria-label="Back to home"><Icon name="back" /></Link>
    <h1 ref={heading} tabIndex={-1}>Found items</h1>
    <p>Sample items · Illustrative campus locations, not actual reports.</p>
    <Link className="item-text-button" to="/found-items">View real reports</Link>
    <form className="gallery-search" role="search" onSubmit={search}>
      <input key={q} name="q" type="search" aria-label="Search sample items" placeholder="Search items or locations" defaultValue={q} maxLength={100} />
      <button type="submit" aria-label="Search"><Icon name="browse" /></button>
    </form>
    <div className="gallery-options">
      <span aria-live="polite">{visible.length} sample {visible.length === 1 ? 'item' : 'items'}</span>
      <select aria-label="Sort" value={oldest ? 'oldest' : 'newest'} onChange={event => {
        const next = new URLSearchParams(params); next.set('sort', event.target.value); change(next)
      }}><option value="newest">Recently found</option><option value="oldest">Oldest first</option></select>
    </div>
    {!visible.length && <p role="status">No sample items match your search.</p>}
    <ul className="found-grid demo-grid">
      {visible.map(item => <li key={item.id}>
        <div className="item-photo"><img src={`/gallery-demo/${item.photo.file}`} width="640" height="640" alt={item.name} loading="lazy" decoding="async" /></div>
        <strong>{item.name}</strong><span>{item.location}</span>
        <details><summary>Details &amp; photo credit</summary>
          <p>{item.description}</p>
          <p>Sample only. Claims and recovery actions are unavailable.</p>
          <p><a href={item.photo.page} target="_blank" rel="noreferrer">Photo by {item.photo.artist}</a> · {item.photo.licenceUrl
            ? <a href={item.photo.licenceUrl} target="_blank" rel="noreferrer">{item.photo.licence}</a> : item.photo.licence}. Original photograph, unchanged.</p>
        </details>
      </li>)}
    </ul>
  </div>
}
