import { useEffect } from 'react'

export function useSessionRenewal(renewAt: number | undefined) {
  useEffect(() => {
    if (typeof renewAt !== 'number' || !Number.isFinite(renewAt)) return
    const controller = new AbortController()
    let next: number | null = renewAt
    let lastActivity = Date.now()
    let pending = false
    let retried = false
    let timer: number | undefined

    function schedule() {
      clearTimeout(timer)
      if (next === null || pending || document.hidden || controller.signal.aborted) return
      timer = window.setTimeout(() => void renew(), Math.max(100, next - Date.now()))
    }

    async function renew() {
      if (document.hidden || Date.now() - lastActivity > 5 * 60_000 || pending || controller.signal.aborted) return
      pending = true
      try {
        const response = await fetch('/api/auth/renew', {
          method: 'POST', cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(25_000)]),
        })
        if (response.status === 409 && !retried) {
          retried = true
          next = Date.now() + 3_000
        } else {
          const reply = response.status === 200 ? await response.json() : null
          next = Number.isFinite(reply?.renewAt) ? Math.max(Date.now() + 3_000, reply.renewAt) : null
          retried = false
        }
      } catch { next = null }
      finally { pending = false; schedule() }
    }

    function activity() {
      if (Date.now() - lastActivity < 1_000) return
      lastActivity = Date.now()
      if (next !== null && next <= lastActivity) schedule()
    }

    window.addEventListener('pointerdown', activity, { passive: true })
    window.addEventListener('keydown', activity)
    window.addEventListener('focus', activity)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('pointerdown', activity)
      window.removeEventListener('keydown', activity)
      window.removeEventListener('focus', activity)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [renewAt])
}
