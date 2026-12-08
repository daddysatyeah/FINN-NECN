import { useEffect, useState } from 'react'

type RequestState<T> = { kind: 'loading' } | { kind: 'unavailable' } | { kind: 'available'; value: T }
type CompletedRead<T> = { path: string; refresh: number; result: RequestState<T> }

export function useRead<T>(path: string, refresh = 0, retainOnRefresh = false): RequestState<T> {
  const [completed, setCompleted] = useState<CompletedRead<T> | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
    function finish(result: RequestState<T>) {
      if (!controller.signal.aborted) setCompleted({ path, refresh, result })
    }

    void fetch(path, { signal, cache: 'no-store' })
      .then(async (response) => {
        const mediaType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
        if (!response.ok || mediaType !== 'application/json') throw new Error('Invalid JSON response')
        const value: T = await response.json()
        finish({ kind: 'available', value })
      })
      .catch(() => finish({ kind: 'unavailable' }))

    return () => controller.abort()
  }, [path, refresh, retainOnRefresh])

  // Never expose a previous endpoint's response while a new endpoint is loading.
  if (completed?.path !== path || (!retainOnRefresh && completed.refresh !== refresh)) {
    return { kind: 'loading' }
  }
  return completed.result
}
