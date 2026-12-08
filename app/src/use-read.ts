import { useEffect, useState } from 'react'

type RequestState<T> = { kind: 'loading' } | { kind: 'unavailable' } | { kind: 'available'; value: T }
type ReadState<T> = { path: string; refresh: number; result: RequestState<T> }

export function useRead<T>(path: string, refresh = 0, retainOnRefresh = false): RequestState<T> {
  const [state, setState] = useState<ReadState<T>>({ path, refresh, result: { kind: 'loading' } })
  const pathChanged = state.path !== path
  const refreshChanged = state.refresh !== refresh
  const result: RequestState<T> = pathChanged || (refreshChanged && !retainOnRefresh)
    ? { kind: 'loading' } : state.result

  // Adjust during render so a previous endpoint's data cannot be committed to the UI.
  if (pathChanged || refreshChanged) setState({ path, refresh, result })

  useEffect(() => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)])
    function finish(result: RequestState<T>) {
      if (!controller.signal.aborted) {
        setState((current) => current.path === path && current.refresh === refresh
          ? { path, refresh, result } : current)
      }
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

  return result
}
