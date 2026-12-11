import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from './Icon'
import { isStandalone, queueFinnWorker } from './pwa'

const openingKey = 'finn:opening-seen'
let seenDuringVisit = false

function shouldShowOpening() {
  if (seenDuringVisit || isStandalone() || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
  try {
    return !window.localStorage.getItem(openingKey)
  } catch {
    return true
  }
}

export function Opening() {
  const [visible, setVisible] = useState(shouldShowOpening)

  useEffect(() => {
    seenDuringVisit = true
    try {
      window.localStorage.setItem(openingKey, '1')
    } catch {
      // Storage may be disabled. This page still remembers the visit in memory.
    }
  }, [])

  useEffect(() => {
    if (!visible) {
      queueFinnWorker()
      return
    }
    const finish = () => setVisible(false)
    const preference = window.matchMedia('(prefers-reduced-motion: reduce)')
    const respectMotionChange = () => {
      if (preference.matches) finish()
    }

    const fallback = window.setTimeout(finish, 1800)
    window.addEventListener('focusin', finish)
    window.addEventListener('pointerdown', finish)
    preference.addEventListener('change', respectMotionChange)

    return () => {
      window.clearTimeout(fallback)
      window.removeEventListener('focusin', finish)
      window.removeEventListener('pointerdown', finish)
      preference.removeEventListener('change', respectMotionChange)
    }
  }, [visible])

  if (!visible) return null
  return (
    <div className="opening" aria-hidden="true"
      onAnimationEnd={(event) => {
        if (event.currentTarget === event.target) setVisible(false)
      }}>
      <span>FINN</span>
    </div>
  )
}

export function BrandReveal() {
  const [sequence, setSequence] = useState(0)
  useEffect(() => {
    const reveal = () => {
      if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) setSequence(value => value + 1)
    }
    window.addEventListener('finn:brand-reveal', reveal)
    return () => window.removeEventListener('finn:brand-reveal', reveal)
  }, [])
  useEffect(() => {
    if (!sequence) return
    const timer = window.setTimeout(() => setSequence(0), 750)
    return () => window.clearTimeout(timer)
  }, [sequence])
  return sequence ? <div key={sequence} className="opening brand-reveal" aria-hidden="true"><span>FINN</span></div> : null
}

export function LiquidLink({ label, to, outlined = false }: { label: string; to: string; outlined?: boolean }) {
  return (
    <Link
      to={to}
      className={outlined ? 'capsule capsule-outline' : 'capsule'}
    >
      <span className="capsule-surface">
        <span className="capsule-label">{label}<Icon name="arrow" /></span>
        <span className="capsule-liquid capsule-label" aria-hidden="true">{label}<Icon name="arrow" /></span>
      </span>
    </Link>
  )
}
