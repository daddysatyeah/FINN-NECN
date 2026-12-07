import { useCallback, useLayoutEffect, useSyncExternalStore } from 'react'
import { useLocation } from 'react-router'

export type DynamicOutcome = 'complaint' | 'review' | 'recovered' | 'tag' | 'qr' | 'copied' | 'shared'

const listeners = new Set<() => void>()
let scope: string | undefined
let outcome: DynamicOutcome | null = null
let expiry: number | undefined

function publish(next: DynamicOutcome | null) {
  if (outcome === next) return
  outcome = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function expire() {
  if (document.activeElement?.closest('.dyn-status')) {
    expiry = window.setTimeout(expire, 1000)
  } else publish(null)
}

export function useDynamicFeedback() {
  const { key } = useLocation()
  return useCallback((next: DynamicOutcome) => {
    if (scope !== key || outcome === next) return
    clearTimeout(expiry)
    publish(next)
    expiry = window.setTimeout(expire, 8000)
  }, [key])
}

export function useDynamicOutcome() {
  const { key } = useLocation()
  const snapshot = useSyncExternalStore(subscribe, () => outcome)
  useLayoutEffect(() => {
    scope = key
    return () => {
      scope = undefined
      clearTimeout(expiry)
      publish(null)
    }
  }, [key])
  return scope === key ? snapshot : null
}
