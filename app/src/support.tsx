import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router'
import type { SessionState } from '../../shared/phase-02'
import type { SupportStatus } from '../../shared/phase-07'
import { supportActionLinks, supportQuestionLimit, unsafeSupportQuestion } from '../../shared/support'
import type { SupportResult } from '../../shared/support'
import { useRead } from './use-read'
import './phase-02.css'
import './support.css'

const shortcuts = {
  claim: 'Claim an item',
  track: 'Track my report',
  notifications: 'Notifications',
  misuse: 'Report misuse',
} as const
type Topic = keyof typeof shortcuts
const statuses: Record<string, string> = {
  open: 'Published', reserved: 'Handover pending', recovered: 'Recovered', closed: 'Closed',
  held: 'Under review', pending_review: 'Under review', rejected: 'Not published', withdrawn: 'Withdrawn',
  pending: 'Pending verification', handover_pending: 'Handover pending', disputed: 'Disputed', returned: 'Returned',
}

function OwnReports() {
  const result = useRead<SupportStatus>('/api/me/support/reports')
  if (result.kind === 'loading') return <p role="status">Checking your reports…</p>
  if (result.kind === 'unavailable') return <p>Report status is unavailable. Try opening <Link to="/my-reports">My reports</Link>.</p>
  if (!result.value.reports.length) return <p>You haven’t submitted any reports.</p>
  return <>
    <h3>Your recent reports</h3>
    <ul className="support-reports">{result.value.reports.map(({ name, kind, at, state, slug }, index) => {
      const title = name ?? (kind === 'lost' ? 'Photo-only complaint' : 'Found item')
      return <li key={`${at}-${index}`}>
        {slug ? <Link to={`/reports/${slug}`}>{title}</Link> : <strong>{title}</strong>}
        <span>{statuses[state] ?? 'Status unavailable'}</span>
      </li>
    })}</ul>
    <Link to="/my-reports">Open My reports</Link>
  </>
}

function TrackReport() {
  const result = useRead<SessionState>('/api/session')
  if (result.kind === 'loading') return <p role="status">Checking sign-in…</p>
  if (result.kind === 'unavailable') return <p>Report status is unavailable.</p>
  if (result.value.kind !== 'member' || !result.value.profile) {
    return <Link to="/profile?next=/help">Sign in to see your report status</Link>
  }
  return <OwnReports />
}

function faqTopic(value: string): Topic | null {
  const question = value.normalize('NFKC').toLowerCase().trim().replace(/[?!]+$/, '').replace(/\s+/g, ' ')
  if (/^(?:how (?:do i|to) )?(?:track|check|view) my (?:lost |found )?reports?$/.test(question) || question === 'report status') return 'track'
  if (/^(?:how (?:do i|to) )?claim (?:an |my |the )?item$/.test(question)) return 'claim'
  if (/^(?:(?:how (?:do i|to) )?(?:enable|disable|manage) )?(?:browser )?notifications$/.test(question)) return 'notifications'
  if (/^(?:how (?:do i|to) )?(?:report misuse|appeal(?: (?:a|my) (?:warning|restriction|hold))?)$/.test(question)) return 'misuse'
  return null
}

const teluguStatuses: Record<string, string> = {
  open: 'ప్రచురించబడింది', reserved: 'అప్పగింత పెండింగ్‌లో ఉంది', recovered: 'తిరిగి అందింది', closed: 'ముగిసింది',
  held: 'సమీక్షలో ఉంది', pending_review: 'సమీక్షలో ఉంది', rejected: 'ప్రచురించబడలేదు', withdrawn: 'ఉపసంహరించారు',
  pending: 'ధృవీకరణ పెండింగ్‌లో ఉంది', handover_pending: 'అప్పగింత పెండింగ్‌లో ఉంది', disputed: 'వివాదంలో ఉంది', returned: 'తిరిగి ఇచ్చారు',
}

function AskResult({ result }: { result: SupportResult }) {
  const english = result.language === 'en'
  const language = english ? 'en' : 'te'
  if (result.kind === 'answer') return <div lang={language}>
    <p lang={language}>{result.text}</p>
    {Array.isArray(result.actions) && result.actions.length > 0 && <div className="support-actions">
      {result.actions.slice(0, 2).filter((action) => Object.hasOwn(supportActionLinks, action)).map((action) => {
        const link = supportActionLinks[action]
        return <Link className="account-button" key={action} to={link.to}>{link[language]}</Link>
      })}
    </div>}
  </div>
  if (result.kind === 'sign_in') return <Link to="/profile?next=/help" lang={language}>
    {english ? 'Sign in to see your status' : 'మీ స్టేటస్ చూడడానికి సైన్ ఇన్ చేయండి'}
  </Link>
  if (result.kind === 'faq') {
    const unavailable = result.reason === 'unavailable'
    return <p lang={language}>{english
      ? unavailable ? 'AI support is unavailable right now. Try a topic above.'
        : 'I can help with these FAQs and show the status of your own reports.'
      : unavailable ? 'ప్రస్తుతం AI సహాయం అందుబాటులో లేదు. పైన ఉన్న అంశాల్లో ఒకటి ఎంచుకోండి.'
        : 'పైన ఉన్న ప్రశ్నలకు సహాయం చేయగలను. మీ రిపోర్టుల స్థితిని కూడా చూపించగలను.'}</p>
  }
  const labels = {
    reports: ['Your recent reports', 'మీ ఇటీవలి రిపోర్టులు'],
    claims: ['Your recent claims', 'మీ ఇటీవలి క్లెయిమ్‌లు'],
    history: ['Your recent recoveries', 'మీ ఇటీవలి రికవరీలు'],
  }
  return <div lang={language}>
    <h3>{labels[result.area][english ? 0 : 1]}</h3>
    {result.items.length ? <ul className="support-reports">{result.items.map(({ name, state, slug }, index) =>
      <li key={index}>
        {slug ? <Link to={`/reports/${slug}`}>{name ?? (english ? 'Item' : 'వస్తువు')}</Link>
          : <strong>{name ?? (english ? 'Item' : 'వస్తువు')}</strong>}
        <span>{english ? (statuses[state] ?? 'Status unavailable') : (teluguStatuses[state] ?? 'స్థితి అందుబాటులో లేదు')}</span>
      </li>)}</ul> : <p>{english ? 'Nothing to show here yet.' : 'చూపించడానికి ఇంకా ఏమీ లేదు.'}</p>}
    <Link to="/my-reports">{english ? 'Open My reports' : 'My reports తెరవండి'}</Link>
  </div>
}

export function SupportHelp() {
  const [topic, setTopic] = useState<Topic | null>(null)
  const [result, setResult] = useState<SupportResult | null>(null)
  const [pending, setPending] = useState(false)
  const [context, setContext] = useState<string | null>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => { active.current?.abort() }, [])

  if (import.meta.env.MODE === 'seminar') return <div className="support-help">
    <p>Live Ask FINN and account actions are unavailable in the seminar showcase.</p>
    <p>Browse <Link to="/found-items">Found items</Link> or see sample verified returns in <Link to="/campus-heroes">Campus Heroes</Link>.</p>
    <a href="/seminar-photos">Photo credits</a>
  </div>

  async function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const question = String(new FormData(event.currentTarget).get('question') ?? '').trim()
    if (!question || active.current) return
    setTopic(null)
    const language = /\p{Script=Telugu}/u.test(question) ? 'te' : 'en'
    if (unsafeSupportQuestion(question)) {
      setResult({ kind: 'faq', reason: 'private', language })
      setContext(null)
      return
    }
    const controller = new AbortController()
    active.current = controller
    setPending(true)
    setResult(null)
    let answer: SupportResult = { kind: 'faq', reason: 'unavailable', language }
    try {
      const response = await fetch('/api/support/ask', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
        body: JSON.stringify({ question, context }),
      })
      if (response.ok) answer = await response.json()
    } catch {
      // Preserve the authored shortcuts when chat is unreachable.
    } finally {
      if (active.current === controller) active.current = null
    }
    if (controller.signal.aborted) return
    setResult(answer)
    setPending(false)
    if (answer.kind === 'answer') setContext(answer.context)
    else if (answer.kind !== 'faq' || answer.reason !== 'unavailable') setContext(null)
    if (answer.kind === 'faq' && answer.reason === 'unavailable') setTopic(faqTopic(question))
  }
  return <div className="support-help">
    <div className="support-shortcuts" aria-label="Support topics">
      {(Object.keys(shortcuts) as Topic[]).map((name) => <button key={name} type="button"
        aria-pressed={topic === name} onClick={() => {
          active.current?.abort()
          active.current = null
          setPending(false)
          setResult(null)
          setContext(null)
          setTopic(name)
        }}>{shortcuts[name]}</button>)}
    </div>
    <div className="support-answer" aria-live="polite">
      {pending && <p role="status">Checking…</p>}
      {result && <AskResult result={result} />}
      {topic === 'track' && <TrackReport />}
      {topic === 'claim' && <p>Open the item in <Link to="/found-items">Found items</Link> and choose “This is mine”. Add private evidence the finder can check. A return needs confirmation from both people. Disputed claims stay pending.</p>}
      {topic === 'notifications' && <p>Open <Link to="/notifications">Notifications</Link> to manage alerts. Your in-app inbox is available even when browser permission is off.</p>}
      {topic === 'misuse' && <p>Use <Link to="/moderation">Moderation and appeals</Link> to flag a public listing or appeal a decision on your account. A concern or an appeal stays pending while it is unresolved.</p>}
    </div>
    <form className="support-ask" onSubmit={ask}>
      <input name="question" aria-label="Ask FINN" placeholder="Ask FINN" maxLength={supportQuestionLimit} autoComplete="off" required />
      <button className="account-button" type="submit" disabled={pending}>Ask</button>
    </form>
  </div>
}
