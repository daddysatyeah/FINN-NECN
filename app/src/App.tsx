import { Component, lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { Link, Navigate, NavLink, useLocation } from 'react-router'
import { Icon } from './Icon'
import { BrandReveal, LiquidLink, Opening } from './motion'
import { DynamicBar, SupportHelp } from './dynamic-bar'
import { heroVerificationPattern } from '../../shared/hero-card'
import { Avatar } from './avatar'
import { AvatarPreferenceProvider, useAvatarPreference } from './avatar-preference'
import { queueFinnWorker } from './pwa'
import { tagFinderPath, tagManagerPath } from '../../shared/personal-tags'
import { RouteLoading, reportRoutes, galleryRoutes, accountRoutes, heroRoutes, installRoutes, tagRoutes, moderationRoutes, reviewRoutes, cardRoutes } from './route-assets'

const ReportAccess = reportRoutes.component(module => module.ReportAccess)
const HomeObjects = lazy(() => import('./home-objects').then(module => ({ default: module.HomeObjects })))
const FoundGallery = galleryRoutes.component(module => module.FoundGallery)
const PublicItem = galleryRoutes.component(module => module.PublicItem)
const ProfilePage = accountRoutes.component(module => module.ProfilePage)
const ReportsPage = accountRoutes.component(module => module.ReportsPage)
const NotificationsPage = accountRoutes.component(module => module.NotificationsPage)
const HeroesPage = heroRoutes.component(module => module.HeroesPage)
const AvatarPage = accountRoutes.component(module => module.AvatarPage)
const SettingsPage = accountRoutes.component(module => module.SettingsPage)
const InstallSharePage = installRoutes.component(module => module.InstallSharePage)
const TagManagementPage = tagRoutes.component(module => module.TagManagementPage)
const TagFinderPage = tagRoutes.component(module => module.TagFinderPage)
const ModerationPage = moderationRoutes.component(module => module.ModerationPage)
const LocalReviewPage = reviewRoutes.component(module => module.LocalReviewPage)
const HeroCardPage = cardRoutes.component(module => module.HeroCardPage)
const HeroVerificationPage = cardRoutes.component(module => module.HeroVerificationPage)

class RouteBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

const destinations = {
  '/lost': { title: 'Lost', status: 'Lost reports aren’t available yet.' },
  '/found': { title: 'Found', status: 'Found reports aren’t available yet.' },
  '/found-items': { title: 'Found items', status: 'Browsing found items isn’t available yet.' },
  '/my-reports': { title: 'My reports', status: 'Report tracking isn’t available yet.' },
  '/campus-heroes': { title: 'Campus Heroes', status: 'Campus Heroes isn’t available yet.' },
  '/notifications': { title: 'Notifications', status: 'Notifications aren’t available yet.' },
  '/profile': { title: 'Your profile', status: 'Sign-in and profile setup aren’t available yet.' },
  '/settings': { title: 'Settings', status: '' },
  '/install-and-share': { title: 'Install and share FINN', status: '' },
  [tagManagerPath]: { title: 'FINN Tags', status: '' },
  '/avatar': { title: 'Your avatar', status: '' },
  '/help': { title: 'Help & support', status: '' },
  '/moderation': { title: 'Moderation and appeals', status: '' },
  '/review': { title: 'Private review', status: '' },
  '/hero-card': { title: 'Campus Hero card', status: '' },
} as const

const unknownPage = { title: 'Page not found', status: 'This page doesn’t exist.' }
const seminar = import.meta.env.MODE === 'seminar'

const navigation = [
  { to: '/', label: 'Home', icon: 'home' },
  { to: '/found-items', label: 'Found items', icon: 'browse' },
  { to: '/my-reports', label: 'My reports', icon: 'reports' },
  { to: '/help', label: 'Help', icon: 'help' },
] as const

function AccountLink() {
  const { selection } = useAvatarPreference()
  return <Link className="icon-link profile-link" to="/profile" aria-label="Your profile">
    <span className="profile-link-surface">
      <Avatar variant={selection} placement="navigation" />
    </span>
  </Link>
}

function Header() {
  return (
    <header className="site-header">
      <Link className="brand" to="/" aria-label="FINN home" onClick={(event) => {
        if (event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey) {
          window.dispatchEvent(new Event('finn:brand-reveal'))
        }
      }}>FINN</Link>
      <span className="campus-label">NECN</span>
      <nav className="header-links" aria-label="Campus and account">
        <Link className="desktop-heroes" to="/campus-heroes">Campus Heroes</Link>
        <Link className="icon-link" to="/notifications" aria-label="Notifications"><Icon name="bell" /></Link>
        <AccountLink />
      </nav>
    </header>
  )
}

function Footer() {
  return (
    <footer className="site-footer">
      <div className="college">
        Narayana Engineering College
        <span>Nellore, Andhra Pradesh</span>
      </div>
      <nav className="dock" aria-label="Main navigation">
        {navigation.map(({ to, label, icon }) => (
          <NavLink key={to} to={to} end aria-label={label}><Icon name={icon} /></NavLink>
        ))}
      </nav>
    </footer>
  )
}

export function App() {
  return <AvatarPreferenceProvider><FinnShell /></AvatarPreferenceProvider>
}

function FinnShell() {
  const { pathname } = useLocation()
  const path = pathname.replace(/\/+$/, '') || '/'
  const home = path === '/'
  const reportKind = path === '/lost' ? 'lost' : path === '/found' ? 'found' : null
  const publicSlug = /^\/reports\/([A-Za-z0-9_-]{8,80})$/.exec(path)?.[1]
  const heroSlug = /^\/hero-card\/([A-Za-z0-9_-]{8,80})$/.exec(path)?.[1]
  const heroCard = path === '/hero-card' || !!heroSlug
  const tagPage = path.startsWith(tagFinderPath)
  const verificationCode = path.startsWith('/h/') && heroVerificationPattern.test(path.slice(3)) ? path.slice(3) : null
  const catalogue = path === '/found-items' || !!publicSlug
  const campusPage = ['/profile', '/my-reports', '/notifications', '/campus-heroes', '/settings', '/install-and-share', tagManagerPath, '/avatar', '/help', '/moderation', '/review'].includes(path)
  const page = tagPage ? { title: 'Found this?', status: 'This FINN Tag is unavailable.' }
    : verificationCode ? { title: 'Campus Hero verification', status: '' }
    : heroCard ? destinations['/hero-card']
    : publicSlug ? { title: 'Item details', status: '' }
    : destinations[path as keyof typeof destinations] ?? unknownPage
  const mainContent = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const previousPath = useRef(path)
  const title = home ? 'FINN' : `${page.title} | FINN`

  useEffect(() => {
    if (!home) queueFinnWorker()
  }, [home])

  useLayoutEffect(() => {
    document.title = title
    if (previousPath.current === path) return
    previousPath.current = path
    window.scrollTo(0, 0)
    const main = mainContent.current
    if (!main) return
    let focusTarget: HTMLElement = heading.current ?? main
    focusTarget.focus({ preventScroll: true })
    // The destination may still be loading. Transfer focus only if the user
    // hasn't moved on from the temporary focus target.
    const observer = new MutationObserver(() => {
      const next = heading.current
      if (!next || next === focusTarget) return
      if (document.activeElement === focusTarget || (!focusTarget.isConnected && document.activeElement === document.body)) {
        next.focus({ preventScroll: true })
        focusTarget = next
      } else observer.disconnect()
      if (!main.querySelector('[data-route-loading]')) observer.disconnect()
    })
    observer.observe(main, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [path, title])

  if (path === '/avatar-studio') return <Navigate to="/avatar" replace />

  return (
    <div className="site-shell">
      <a className="skip-link" href="#main-content" onClick={(event) => {
        event.preventDefault()
        mainContent.current?.focus()
      }}>Skip to content</a>
      <Header />
      <DynamicBar />
      {seminar && <p className="seminar-note">Seminar showcase · Sample data</p>}
      <main ref={mainContent} id="main-content" className={home ? 'home' : seminar && reportKind ? 'destination' : reportKind ? 'report-main'
        : catalogue ? 'item-main' : heroCard ? 'hero-card-main' : path === '/campus-heroes' ? 'showcase-main'
          : campusPage ? 'destination campus-page' : 'destination'} tabIndex={-1}>
        {home ? (
          <>
            <Suspense fallback={null}><HomeObjects /></Suspense>
            <div className="home-content">
              <h1 ref={heading} tabIndex={-1}><span>Lost</span>{' '}<span>something?</span></h1>
              <p className="subtitle">Let's get it back.</p>
              <div className="home-actions">
                <LiquidLink label="Lost" to="/lost" />
                <LiquidLink label="Found" to="/found" outlined />
              </div>
              <Link className="browse-link" to="/found-items">Found items<Icon name="arrow" /></Link>
            </div>
            <Link className="mobile-heroes" to="/campus-heroes">
              <Icon name="star" /><span>Campus Heroes</span><Icon name="arrow" />
            </Link>
          </>
        ) : <RouteBoundary key={path} fallback={<div className="destination-content">
          <h1 ref={heading} tabIndex={-1}>{page.title}</h1>
          <p role="status">{page.status || 'This page is unavailable.'}</p>
          <Link className="back-link" to="/"><Icon name="back" />Back to home</Link>
        </div>}><RouteLoading.Provider value={reportKind || heroCard || publicSlug || catalogue || path === '/campus-heroes' ? <div className="destination-content" data-route-loading>
          <h1 ref={heading} tabIndex={-1}>{page.title}</h1>
          <p role="status">Loading…</p>
          <Link className="back-link" to="/"><Icon name="back" />Back to home</Link>
        </div> : <p role="status" data-route-loading>Loading…</p>}>{seminar && !catalogue && path !== '/campus-heroes' && path !== '/help' ? (
          <div className="destination-content">
            <h1 ref={heading} tabIndex={-1}>{page.title}</h1>
            <p>{page === unknownPage ? page.status : 'This showcase is read-only. Sign-in, reporting and account actions are unavailable.'}</p>
            <Link className="back-link" to="/"><Icon name="back" />Back to home</Link>
          </div>
        ) : reportKind ? (
          <ReportAccess key={reportKind} kind={reportKind} title={page.title} unavailable={page.status} heading={heading} />
        ) : heroCard ? <HeroCardPage slug={heroSlug} heading={heading} />
          : verificationCode ? <div className="destination-content">
            <h1 ref={heading} tabIndex={-1}>Campus Hero verification</h1>
            <HeroVerificationPage code={verificationCode} />
          </div>
          : publicSlug ? <PublicItem key={publicSlug} slug={publicSlug} heading={heading} />
          : path === '/found-items' ? <FoundGallery unavailable={page.status} heading={heading} />
          : path === '/campus-heroes' ? <HeroesPage heading={heading} unavailable={page.status} />
          : (
          <div key={path} className="destination-content">
            <h1 ref={heading} tabIndex={-1}>{page.title}</h1>
            {path === '/profile' ? <ProfilePage unavailable={page.status} />
              : path === '/my-reports' ? <ReportsPage unavailable={page.status} />
              : path === '/notifications' ? <NotificationsPage unavailable={page.status} />
              : path === '/avatar' ? <AvatarPage />
              : path === '/settings' ? <SettingsPage />
              : path === '/install-and-share' ? <InstallSharePage />
              : path === tagManagerPath ? <TagManagementPage />
              : tagPage ? <TagFinderPage code={path.slice(tagFinderPath.length)} />
              : path === '/help' ? <SupportHelp />
              : path === '/moderation' ? <ModerationPage />
              : path === '/review' ? <LocalReviewPage />
              : <p>{page.status}</p>}
            <Link className="back-link" to="/"><Icon name="back" />Back to home</Link>
          </div>
        )}</RouteLoading.Provider></RouteBoundary>}
      </main>
      <Footer />
      {home && <Opening />}
      <BrandReveal />
    </div>
  )
}
