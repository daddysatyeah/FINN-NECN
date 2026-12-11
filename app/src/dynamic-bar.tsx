import { useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { Link, useLocation } from 'react-router'
import { useDynamicOutcome } from './dynamic-feedback'
import type { DynamicOutcome } from './dynamic-feedback'
import './dynamic-bar.css'
import { RouteLoading, supportRoutes } from './route-assets'

export const SupportHelp = supportRoutes.component(module => module.SupportHelp)

const paths = {
  plus: 'M6 10h8m-4-4v8',
  close: 'm7 7 6 6m0-6-6 6',
  arrow: 'M5 14 14 5m-6 0h6v6',
  report: 'M6 3.5h6l3 3v10H5v-13zM8 10.5l1.5 1.5 2.7-2.7',
  complete: 'm5 10 3 3 7-7',
  tag: 'M4.5 5h6l5 5-6 6-5-5zM7.5 8h.01',
  pending: 'M10 5v5l3 2M16.5 10a6.5 6.5 0 1 1-13 0 6.5 6.5 0 0 1 13 0Z',
} as const

const messages: Record<DynamicOutcome, { label: string; icon: keyof typeof paths; action?: { label: string; to: string } }> = {
  complaint: { label: 'Complaint registered.', icon: 'report', action: { label: 'My reports', to: '/my-reports' } },
  review: { label: 'Complaint under review.', icon: 'pending', action: { label: 'Review status', to: '/moderation' } },
  recovered: { label: 'Item recovered.', icon: 'complete', action: { label: 'Recovery history', to: '/profile' } },
  tag: { label: 'Tag created', icon: 'tag' },
  qr: { label: 'QR ready. Download requested.', icon: 'complete' },
  copied: { label: 'Link copied', icon: 'complete' },
  shared: { label: 'Share action accepted', icon: 'complete' },
}

function Glyph({ name }: { name: keyof typeof paths }) {
  return <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={paths[name]} />
  </svg>
}

export function DynamicBar() {
  const { pathname } = useLocation()
  const outcome = useDynamicOutcome()
  const contextual = outcome ? messages[outcome] : null
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const widget = useRef<HTMLDivElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const dismiss = useRef<HTMLButtonElement>(null)
  const launch = useRef<HTMLAnchorElement>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  const restoreFocus = useRef(true)

  useEffect(() => {
    if (dialog.current?.open) {
      restoreFocus.current = false
      dialog.current.close()
    }
  }, [pathname])

  useEffect(() => () => clearTimeout(closeTimer.current), [])

  useEffect(() => {
    const viewport = window.visualViewport
    const panel = dialog.current
    if (!open || !viewport || !panel) return
    const resize = () => {
      panel.style.setProperty('--dyn-visible-top', `${viewport.offsetTop}px`)
      panel.style.setProperty('--dyn-visible-bottom', `${viewport.offsetTop + viewport.height}px`)
    }
    resize()
    viewport.addEventListener('resize', resize)
    viewport.addEventListener('scroll', resize)
    return () => {
      viewport.removeEventListener('resize', resize)
      viewport.removeEventListener('scroll', resize)
      panel.style.removeProperty('--dyn-visible-top')
      panel.style.removeProperty('--dyn-visible-bottom')
    }
  }, [open])

  function openPanel(event: MouseEvent<HTMLAnchorElement>) {
    const panel = dialog.current
    if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || !panel?.showModal) return
    event.preventDefault()
    if (panel.open) return
    const rail = widget.current?.firstElementChild as HTMLElement | null | undefined
    if (rail) {
      panel.style.setProperty('--dyn-from-w', `${rail.offsetWidth}px`)
      panel.style.setProperty('--dyn-from-h', `${rail.offsetHeight}px`)
    }
    panel.showModal()
    setOpen(true)
    dismiss.current?.focus({ preventScroll: true })
  }

  function closePanel() {
    const panel = dialog.current
    if (!panel?.open || closing) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      panel.close()
      return
    }
    setClosing(true)
    closeTimer.current = window.setTimeout(() => panel.close(), 290)
  }

  return <>
    <div ref={widget} className="dyn-widget" data-open={open || undefined}>
      {contextual ? <div className="dyn-status" key={outcome}>
        <div className="dyn-status-icon"><Glyph name={contextual.icon} /></div>
        <div className="dyn-status-copy">
          {contextual.action ? <Link to={contextual.action.to} className="dyn-status-link" aria-label={contextual.action.label} aria-describedby="dynamic-context-label">
            <strong id="dynamic-context-label">{contextual.label}</strong>
            <span>{contextual.action.label}<Glyph name="arrow" /></span>
          </Link> : <strong>{contextual.label}</strong>}
        </div>
        <Link className="profile-link dyn-status-help" to="/help" ref={launch} aria-label="FINN support"
          aria-haspopup="dialog" aria-expanded={open} onClick={openPanel}>
          <span className="profile-link-surface"><Glyph name="plus" /></span>
        </Link>
      </div> : <Link className="profile-link dyn-trigger" to="/help" ref={launch} aria-label="FINN support"
        aria-haspopup="dialog" aria-expanded={open} onClick={openPanel}>
        <span className="profile-link-surface dyn-face">
          <span className="dyn-wordmark">FINN</span><span className="dyn-plus"><Glyph name="plus" /></span>
        </span>
      </Link>}
    </div>
    <dialog ref={dialog} className="dyn-panel" data-closing={closing || undefined} aria-labelledby="dynamic-help-title"
      onCancel={(event) => { event.preventDefault(); closePanel() }}
      onClose={() => {
        clearTimeout(closeTimer.current)
        setOpen(false)
        setClosing(false)
        if (restoreFocus.current) requestAnimationFrame(() => launch.current?.focus({ preventScroll: true }))
        restoreFocus.current = true
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) closePanel()
        else if (event.target instanceof Element && event.target.closest('a')) {
          restoreFocus.current = false
          dialog.current?.close()
        }
      }}>
      <div className="dyn-panel-header">
        <span className="dyn-wordmark">FINN</span>
        <h2 id="dynamic-help-title">Ask FINN</h2>
        <button type="button" ref={dismiss} aria-label="Close support" onClick={closePanel}><Glyph name="close" /></button>
      </div>
      <div className="dyn-panel-body">
        {open && <RouteLoading.Provider value={<p role="status">Loading support…</p>}><SupportHelp /></RouteLoading.Provider>}
      </div>
    </dialog>
  </>
}
