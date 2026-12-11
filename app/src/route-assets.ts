import { createContext, createElement, useContext, useEffect, useSyncExternalStore } from 'react'
import type { ComponentType, ReactNode } from 'react'

export const RouteLoading = createContext<ReactNode>(createElement('p', { role: 'status' }, 'Loading…'))

function routeModule<M>(loader: () => Promise<M>) {
  let loaded: M | undefined
  let pending: Promise<void> | undefined
  let failed = false
  let failure: unknown
  let observed = false
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const snapshot = () => loaded ? 2 : failed ? 1 : 0
  function preload() {
    return pending ??= loader().then(module => { loaded = module }).catch(error => {
      failed = true
      failure = error
      throw error
    }).finally(() => { for (const listener of listeners) listener() })
  }
  return {
    preload,
    hint() {
      void preload().catch(() => {
        // A failed background hint must not poison a route the user hasn't
        // opened. A real navigation gets its own attempt and error boundary.
        if (!observed) { pending = undefined; failed = false; failure = undefined }
      })
    },
    component<P extends object>(select: (module: M) => ComponentType<P>) {
      return function DeferredRoute(props: P) {
        useSyncExternalStore(subscribe, snapshot)
        const fallback = useContext(RouteLoading)
        useEffect(() => { void preload().catch(() => undefined) }, [])
        observed = true
        if (failed) throw failure
        if (!loaded) return fallback
        // Once a module is loaded, every export renders synchronously. Creating
        // another React.lazy wrapper here would suspend an already fetched route.
        // Explicit pending state avoids fallback minimum-duration delays before
        // mounting the real page and starting its required authenticated reads.
        return createElement(select(loaded), props)
      }
    },
  }
}

export const reportRoutes = routeModule(() => import('./report-flow'))
export const galleryRoutes = routeModule(() => import('./found-gallery'))
export const accountRoutes = routeModule(() => import('./campus-pages'))
export const heroRoutes = routeModule(() => import('./campus-heroes'))
export const installRoutes = routeModule(() => import('./install-share'))
export const tagRoutes = routeModule(() => import('./personal-tags'))
export const moderationRoutes = routeModule(() => import('./moderation'))
export const reviewRoutes = routeModule(() => import('./local-review'))
export const cardRoutes = routeModule(() => import('./hero-card'))
export const supportRoutes = routeModule(() => import('./support'))

function assetsFor(path: string) {
  if (path === '/lost' || path === '/found') return reportRoutes
  if (path === '/found-items' || path.startsWith('/reports/')) return galleryRoutes
  if (['/profile', '/my-reports', '/notifications', '/avatar', '/settings'].includes(path)) return accountRoutes
  if (path === '/campus-heroes') return heroRoutes
  if (path === '/install-and-share') return installRoutes
  if (path === '/finn-tags' || path.startsWith('/tag/')) return tagRoutes
  if (path === '/moderation') return moderationRoutes
  if (path === '/review') return reviewRoutes
  if (path === '/hero-card' || path.startsWith('/hero-card/') || path.startsWith('/h/')) return cardRoutes
  if (path === '/help') return supportRoutes
}

export function enableRoutePrefetch(root: HTMLElement) {
  const hinted = new Set<unknown>()
  const preload = (path: string) => {
    const assets = assetsFor(path)
    if (assets && !hinted.has(assets)) { hinted.add(assets); assets.hint() }
  }
  const intent = (event: Event) => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!(anchor instanceof HTMLAnchorElement) || anchor.download || (anchor.target && anchor.target !== '_self')) return
    const url = new URL(anchor.href, location.href)
    if (url.origin === location.origin) preload(url.pathname)
  }
  root.addEventListener('pointerover', intent, { passive: true })
  root.addEventListener('pointerdown', intent, { passive: true })
  root.addEventListener('focusin', intent)

  // Code only: no identity, report, photo or other API prefetch. Keep background
  // parsing after the cinematic opening and respect data-saving/slow connections.
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection
  if (connection?.saveData || /(^|-)2g$/.test(connection?.effectiveType ?? '')) return
  const critical = ['/lost', '/found-items', '/profile', '/campus-heroes']
  const next = () => {
    if (document.visibilityState !== 'visible') return
    const path = critical.shift()
    if (!path) return
    const run = () => { preload(path); void assetsFor(path)?.preload().catch(() => undefined).finally(next) }
    if (typeof requestIdleCallback === 'function') requestIdleCallback(run, { timeout: 3000 })
    else window.setTimeout(run, 100)
  }
  const afterLoad = () => window.setTimeout(next, 1900)
  if (document.readyState === 'complete') afterLoad()
  else window.addEventListener('load', afterLoad, { once: true })
}
