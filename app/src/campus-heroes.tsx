import type { RefObject } from 'react'
import { Link } from 'react-router'
import { heroDate } from '../../shared/hero-card'
import type { HeroCard } from '../../shared/hero-card'
import { recoveryDurationLabel } from '../../shared/phase-05'
import type { CampusImpact } from '../../shared/phase-05'
import type { Hero } from '../../shared/phase-06'
import { Avatar } from './avatar'
import { useAvatarPreference } from './avatar-preference'
import { Icon } from './Icon'
import { useRead } from './use-read'
import './campus-heroes.css'

export function HeroesPage({ heading, unavailable }: { heading: RefObject<HTMLHeadingElement | null>; unavailable: string }) {
  const { selection, revision } = useAvatarPreference()
  const heroes = useRead<Hero[]>('/api/heroes', revision)
  const card = useRead<HeroCard>('/api/me/hero-card', revision, true)
  const weekly = heroes.kind === 'available' ? heroes.value : []
  const featured = weekly[0]
  return <div className="heroes-showcase">
    <Link className="showcase-back back-link" to="/"><Icon name="back" />Back to home</Link>
    <div className="showcase-masthead">
      <h1 ref={heading} tabIndex={-1}>Campus Heroes<span aria-hidden="true">.</span></h1>
      <p>A verified return. A moment to say thanks.</p>
    </div>
    <div className="showcase-display">
      <section className="showcase-award" aria-label="Featured recognition">
        <div className="showcase-plaque-heading">
          <h2>Featured recognition</h2>
          {featured && <time dateTime={featured.recognizedAt}>{heroDate(featured.recognizedAt)}</time>}
        </div>
        <div className="showcase-plaque-figure">
          <Avatar variant={featured?.avatar.graduate} placement="plaque" />
        </div>
        <span className="showcase-recognition-mark"><Icon name="star" />{featured ? 'Campus Hero' : 'Campus Heroes'}</span>
        {featured?.name && featured.name !== 'Campus Hero' && <h3>{featured.name}</h3>}
        <p className="showcase-plaque-message">{featured ? 'Thank you for bringing it back.' : 'Recognition follows a confirmed return.'}</p>
      </section>
      <div className="showcase-side">
        <section className="showcase-week" aria-labelledby="showcase-week-title">
          <div className="showcase-week-heading">
            <h2 id="showcase-week-title">This week</h2><span>Seven-day recognition</span>
          </div>
          {heroes.kind === 'unavailable' ? <p role="status">{unavailable}</p>
            : heroes.kind === 'loading' ? <p role="status">Loading Campus Heroes…</p>
              : weekly.length ? <ul className="showcase-week-list">
                {weekly.map((hero, index) => <li key={`${hero.recognizedAt}-${index}`} className="hero-entry">
                  <Avatar variant={hero.avatar.graduate} placement="award" />
                  <strong>{hero.name}</strong>
                </li>)}
              </ul> : <div className="showcase-week-empty">
                <p>No heroes yet.</p>
                <p>Finders who opt in appear here for seven days after a confirmed return.</p>
              </div>}
        </section>
        <div className="showcase-personal">
          <p>Confirmed a return as the finder?</p>
          <Link className="hero-personal-card" to="/hero-card">
            {card.kind === 'available' && selection && <Avatar variant={selection} placement="navigation" />}
            <span>Your Campus Hero card</span><Icon name="arrow" />
          </Link>
        </div>
      </div>
    </div>
    <Impact />
    <section className="showcase-rules" aria-labelledby="showcase-rules-title">
      <h2 id="showcase-rules-title">How it works</h2>
      <ol>
        <li><span className="showcase-rule-icon"><Icon name="check" /></span><div><strong>Both confirm the handover.</strong><p>The finder and the person collecting the item each confirm the return.</p></div></li>
        <li><span className="showcase-rule-icon"><Icon name="profile" /></span><div><strong>The finder chooses what to share.</strong><p>A name or avatar is shown only with permission.</p></div></li>
        <li><span className="showcase-rule-icon"><Icon name="star" /></span><div><strong>Recognition lasts seven days.</strong><p>Past recoveries remain in the finder’s private profile.</p></div></li>
      </ol>
    </section>
  </div>
}

function Impact() {
  const impact = useRead<CampusImpact>('/api/impact')
  const data = impact.kind === 'available' ? impact.value : null
  const showTotals = data && data.recovered > 0
  return <section className="showcase-impact" aria-labelledby="showcase-impact-title">
    <div className="showcase-impact-heading">
      <h2 id="showcase-impact-title">FINN Impact</h2>
      {data ? <p>{showTotals ? 'All-time verified returns.' : 'No verified returns yet.'}</p>
        : <p role="status">{impact.kind === 'loading' ? 'Loading recovery totals…' : 'Recovery totals are unavailable.'}</p>}
    </div>
    {showTotals && <>
      <dl>
        <div><dt>Items recovered</dt><dd>{data.recovered}</dd></div>
        <div><dt>Campus Heroes</dt><dd>{data.heroes ?? '—'}</dd></div>
        <div><dt>Median recovery time</dt><dd>{data.medianHours === null ? '—' : recoveryDurationLabel(data.medianHours * 3600)}</dd></div>
      </dl>
      <p className="showcase-impact-note">Time starts at the Found report and is rounded up to an hour.
        {(data.heroes === null || data.medianHours === null) && ' Some totals are shown only when enough returns or finders are represented.'}</p>
    </>}
  </section>
}
