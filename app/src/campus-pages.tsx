import { useState } from 'react'
import type { FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { Profile, SessionState } from '../../shared/phase-02'
import { graduationArtwork, graduationAvatars } from '../../shared/graduation-avatars'
import { noticeTitles } from '../../shared/phase-06'
import type { ActivityPage, ActivitySection, NoticeFilter, NoticePage, ProfileOverview } from '../../shared/phase-06'
import { tagManagerPath } from '../../shared/personal-tags'
import { Avatar } from './avatar'
import { useAvatarPreference } from './avatar-preference'
import { Icon } from './Icon'
import { ProfileAccess, useRead } from './phase-02'
import { PushControls } from './push-controls'
import { WithdrawAction } from './withdraw-action'
import './campus-pages.css'

const labels = {
  open: 'Open', reserved: 'Handover pending', recovered: 'Recovered', held: 'Under review', pending_review: 'Under review',
  rejected: 'Not published', withdrawn: 'Withdrawn', closed: 'Closed', pending: 'Pending verification',
  handover_pending: 'Handover pending', disputed: 'Disputed · pending review', returned: 'Returned',
} as const

function dateLabel(value: string) {
  return new Date(value).toLocaleDateString('en-IN', { dateStyle: 'medium' })
}

function accountLink(path: string) {
  return '/profile?' + new URLSearchParams({ next: path })
}

function NavRows({ items }: { items: [string, string][] }) {
  return <nav className="campus-rows" aria-label="Account links">
    {items.map(([title, to]) => <Link key={to} to={to}>{title}<Icon name="arrow" /></Link>)}
  </nav>
}

export function ProfileLinks({ member = false }: { member?: boolean }) {
  const links: [string, string][] = [['My reports','/my-reports'],['Notifications','/notifications']]
  if (member) links.push(['FINN Tags',tagManagerPath])
  links.push(['Your avatar','/avatar'],['Settings','/settings'],['Help & support','/help'])
  return <NavRows items={links} />
}

export function ProfilePage({ unavailable }: { unavailable: string }) {
  return <ProfileAccess unavailable={unavailable} guestLinks={<ProfileLinks />}
    dashboard={(profile) => <MemberDashboard profile={profile} />} />
}

function ActivityList({ section, from, more }: {
  section: ActivitySection; from: number; more: (next: number) => void
}) {
  const [revision, setRevision] = useState(0)
  const [message, setMessage] = useState('')
  const result = useRead<ActivityPage>(`/api/me/activity?section=${section}&from=${from}`, revision)
  const absent = section === 'lost' ? 'No lost reports yet.' : section === 'found' ? 'No found reports yet.'
    : section === 'claims' ? 'No claims yet.' : 'No recoveries yet.'
  if (result.kind === 'loading') return <p role="status">Loading…</p>
  if (result.kind === 'unavailable') return <p>Activity is unavailable.</p>
  return <>
    {message && <p role="status">{message}</p>}
    {!result.value.items.length && <p>{absent}</p>}
    {result.value.items.length > 0 && <ul className="campus-list">
      {result.value.items.map(({ id, name, slug, status, role, at }) => {
        const title = name ?? (section === 'lost' ? 'Photo-only complaint' : 'Item report')
        return <li key={id}>
          {slug ? <Link to={`/reports/${slug}${role === 'lost' ? '' : '?action=review'}`}>{title}</Link> : <strong>{title}</strong>}
          <span>{labels[status as keyof typeof labels] ?? 'Status unavailable'}</span>
          {section === 'history' && <span>{role === 'finder' ? 'Finder' : 'Claimant'}</span>}
          <time dateTime={at}>{dateLabel(at)}</time>
          {(section === 'lost' || section === 'found') && ['open', 'held', 'pending_review'].includes(status) && <WithdrawAction
            path={`/api/me/reports/${id}`} label="Withdraw report"
            explanation="FINN will close the report and remove its public listing and link. Copies already downloaded or shared may remain."
            onSaved={() => { setMessage('Report withdrawn.'); setRevision((value) => value + 1) }} />}
        </li>
      })}
    </ul>}
    {(from > 0 || result.value.more) && <div className="campus-pager">
      {from > 0 && <button className="account-signout" type="button" onClick={() => more(from - 20)}>Previous</button>}
      {result.value.more && from < 5000 && <button className="account-signout" type="button" onClick={() => more(from + 20)}>More</button>}
    </div>}
  </>
}

export function MemberDashboard({ profile }: { profile: Profile }) {
  const { selection } = useAvatarPreference()
  const overview = useRead<ProfileOverview>('/api/me/profile/overview')
  const [from, setFrom] = useState(0)
  return <div className="campus-pane member-dashboard">
    <div className="profile-heading">
      <Avatar variant={selection} />
      <h2>{profile.fullName}</h2>
    </div>
    {overview.kind === 'available' ? <dl className="profile-stats">
      <div><dt>Lost</dt><dd>{overview.value.lost}</dd></div>
      <div><dt>Found</dt><dd>{overview.value.found}</dd></div>
      <div><dt>Recovered</dt><dd>{overview.value.recovered}</dd></div>
    </dl> : <p role="status">{overview.kind === 'loading' ? 'Loading report counts…' : 'Report counts are unavailable.'}</p>}
    <ProfileLinks member />
    <h2>Recovery history</h2>
    <ActivityList section="history" from={from} more={setFrom} />
  </div>
}

export function ReportsPage({ unavailable }: { unavailable: string }) {
  const session = useRead<SessionState>('/api/session')
  const [params, change] = useSearchParams()
  const tab = params.get('section')
  const section = tab === 'found' || tab === 'claims' ? tab : 'lost'
  const from = pageOffset(params.get('from'))
  if (session.kind === 'loading') return <p role="status">Loading reports…</p>
  if (session.kind === 'unavailable') return <p>{unavailable}</p>
  if (session.value.kind === 'guest' || !session.value.profile) return <Link className="account-button campus-signin"
    to={accountLink('/my-reports')}>Sign in to view your reports</Link>
  return <div className="campus-pane">
    <nav className="campus-tabs" aria-label="Report sections">
      {([['Lost', 'lost'], ['Found', 'found'], ['Claims', 'claims']] as const).map(([text, id]) =>
        <Link key={id} to={`?section=${id}`} aria-current={section === id ? 'page' : undefined}>{text}</Link>)}
    </nav>
    <ActivityList key={section} section={section} from={from} more={(next) => change({ section, from: String(next) })} />
  </div>
}

function pageOffset(value: string | null) {
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 5000 ? parsed : 0
}

export function NotificationsPage({ unavailable }: { unavailable: string }) {
  const [params, change] = useSearchParams()
  const tab = params.get('filter')
  const filter: NoticeFilter = tab === 'match' || tab === 'lost' ? tab : 'all'
  const from = pageOffset(params.get('from'))
  const [refresh, setRefresh] = useState(0)
  const [message, setMessage] = useState('')
  const result = useRead<NoticePage>(`/api/notifications?filter=${filter}&from=${from}`, refresh)

  async function readNotice(id: string) {
    setMessage('')
    try {
      const response = await fetch(`/api/me/notifications/${id}/read`, { method: 'PUT' })
      if (!response.ok) throw new Error()
      setRefresh((value) => value + 1)
    } catch { setMessage('Read status couldn’t be saved.') }
  }

  if (result.kind === 'unavailable') return <p>{unavailable}</p>
  if (result.kind === 'loading') return <p role="status">Loading notifications…</p>
  return <div className="campus-pane">
    <PushControls />
    <nav className="campus-tabs" aria-label="Notification filters">
      {([['All','all'],['Matches','match'],['Lost alerts','lost']] as const).map(([text, id]) =>
        <Link key={id} to={`?filter=${id}`} aria-current={filter === id ? 'page' : undefined}>{text}</Link>)}
    </nav>
    {message && <p role="status">{message}</p>}
    {!result.value.items.length && <p>{filter === 'match' ? 'Automatic match alerts are off.' : filter === 'lost' ? 'No lost alerts yet.' : 'No notifications yet.'}</p>}
    {result.value.items.length > 0 && <ul className="campus-list">
      {result.value.items.map((item) => <li key={item.id}>
        {item.slug ? <Link to={`/reports/${item.slug}${item.kind === 'lost' ? '' : item.kind === 'tag_found' ? '?action=claim' : '?action=review'}`}>
          {noticeTitles[item.kind]}</Link> : <strong>{noticeTitles[item.kind]}</strong>}
        <time dateTime={item.at}>{dateLabel(item.at)}</time>
        {item.kind !== 'lost' && !item.read && <button type="button" className="item-text-button" onClick={() => void readNotice(item.id)}>Mark as read</button>}
      </li>)}
    </ul>}
    {(from > 0 || result.value.more) && <div className="campus-pager">
      {from > 0 && <button className="account-signout" type="button" onClick={() => change({ filter, from: String(from - 20) })}>Previous</button>}
      {result.value.more && from < 5000 && <button className="account-signout" type="button" onClick={() => change({ filter, from: String(from + 20) })}>More</button>}
    </div>}
  </div>
}

function AvatarEditor({ profile }: { profile: ProfileOverview }) {
  const { refreshAfterSave } = useAvatarPreference()
  const art = useRead<{ enabled: boolean }>('/avatar-art/inventory')
  const showChoices = art.kind === 'available' && art.value.enabled === true
  const [saved, setSaved] = useState({
    selection: profile.avatar?.graduate ?? null,
    shareHero: profile.shareHero,
    shareName: profile.shareName,
  })
  const [draft, setDraft] = useState(saved)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const avatarChanged = draft.selection !== saved.selection
  const changed = avatarChanged || draft.shareHero !== saved.shareHero || draft.shareName !== saved.shareName

  function update(patch: Partial<typeof draft>) {
    setDraft((current) => ({ ...current, ...patch }))
    setMessage('')
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !changed) return
    setBusy(true)
    setMessage('')
    try {
      const response = await fetch('/api/me/profile/avatar', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(draft),
      })
      if (response.status !== 204) throw new Error()
      setSaved(draft)
      refreshAfterSave()
      setMessage(avatarChanged ? 'Avatar saved.' : 'Preferences saved.')
    } catch { setMessage('Your changes couldn’t be saved. Try again.') }
    finally { setBusy(false) }
  }

  return <form className="campus-pane avatar-picker" onSubmit={save}>
    {showChoices && <fieldset className="avatar-choices" aria-label="Choose your avatar" disabled={busy}>
      <div className="avatar-options">
        {graduationAvatars.map(({ id, label }) => <label className="avatar-choice" key={id}>
          <input type="radio" name="avatar" value={id} checked={draft.selection === id}
            onChange={() => update({ selection: id })} />
          <img src={graduationArtwork(id)} width="160" height="160" alt="" decoding="async" />
          <span>{label}</span>
        </label>)}
      </div>
    </fieldset>}
    <fieldset className="avatar-visibility" disabled={busy}>
      <legend>Campus Heroes</legend>
      <label className="campus-check"><input type="checkbox" checked={draft.shareHero} onChange={(event) => {
        const shareHero = event.currentTarget.checked
        update({ shareHero, shareName: shareHero && draft.shareName })
      }} /> Show my avatar on Campus Heroes when eligible</label>
      <label className="campus-check"><input type="checkbox" checked={draft.shareName} disabled={!draft.shareHero}
        onChange={(event) => update({ shareName: event.currentTarget.checked })} /> Show my full name on Campus Heroes</label>
    </fieldset>
    <div className="avatar-save">
      <button type="submit" className="account-button" disabled={busy || !changed}>
        {busy ? 'Saving…' : showChoices ? 'Save avatar' : 'Save preferences'}
      </button>
      {message && <p role="status">{message}</p>}
    </div>
  </form>
}

export function AvatarPage() {
  const profile = useRead<ProfileOverview>('/api/me/profile/overview')
  if (profile.kind === 'loading') return <p role="status">Loading avatar…</p>
  if (profile.kind === 'unavailable') return <Link className="account-button campus-signin" to={accountLink('/avatar')}>Sign in to choose an avatar</Link>
  return <AvatarEditor profile={profile.value} />
}

export function SettingsPage() {
  return <div className="campus-pane">
    <NavRows items={ [['Notification preferences','/notifications'],['Your avatar','/avatar'],['Moderation and appeals','/moderation'],
      ['Install and share FINN','/install-and-share']] } />
    <PushControls />
    <details className="campus-account">
      <summary>Account</summary>
      <ProfileAccess unavailable="Account settings are unavailable." />
    </details>
  </div>
}
