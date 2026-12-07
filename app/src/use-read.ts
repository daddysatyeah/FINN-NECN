import { useEffect, useRef, useState } from 'react'

type RequestState<T> = { kind: 'loading' } | { kind: 'unavailable' } | { kind: 'available'; value: T }

export function useRead<T>(path: string, refresh = 0, retainOnRefresh = false) {
  const [result, setResult] = useState<RequestState<T>>({ kind: 'loading' })
  const previousPath = useRef<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    if (previousPath.current !== null && (!retainOnRefresh || previousPath.current !== path)) {
      setResult({ kind: 'loading' })
    }
    previousPath.current = path
    void fetch(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12_000)]), cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Error()
        const value: T = await response.json()
        if (!controller.signal.aborted) setResult({ kind: 'available', value })
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ kind: 'unavailable' })
      })
    return () => controller.abort()
  }, [path, refresh, retainOnRefresh])
  return result
}
