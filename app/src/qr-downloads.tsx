import { useEffect, useRef, useState } from 'react'
import type { MouseEvent } from 'react'
import { useDynamicFeedback } from './dynamic-feedback'

export function QrDownloads({ source, filename, actionsClass, controlClass }: {
  source: string; filename: string; actionsClass: string; controlClass: string
}) {
  const feedback = useDynamicFeedback()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function download(event: MouseEvent<HTMLAnchorElement>, format: 'png' | 'svg') {
    if (event.button !== 0 || event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) return
    event.preventDefault()
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const href = event.currentTarget.href
    setBusy(true)
    setMessage('Preparing QR download…')
    try {
      const response = await fetch(href, { cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) })
      const mime = format === 'png' ? 'image/png' : 'image/svg+xml'
      if (!response.ok || response.headers.get('Content-Type')?.split(';', 1)[0] !== mime) throw new Error()
      const blob = await response.blob()
      if (!blob.size) throw new Error()
      if (controller.signal.aborted) return
      const local = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = local
      link.download = `${filename}.${format}`
      document.body.append(link)
      link.click()
      link.remove()
      window.setTimeout(() => URL.revokeObjectURL(local), 5000)
      setMessage('QR download requested.')
      feedback('qr')
    } catch {
      if (!controller.signal.aborted) setMessage('The QR couldn’t be downloaded. Try again.')
    } finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  return <>
    <div className={actionsClass}>
      <a className={controlClass} href={source + '&download=1'} aria-disabled={busy || undefined} download onClick={(event) => void download(event, 'png')}>Download PNG</a>
      <a className={controlClass} href={source + '&download=1&format=svg'} aria-disabled={busy || undefined} download onClick={(event) => void download(event, 'svg')}>Download SVG</a>
    </div>
    {message && <p role="status">{message}</p>}
  </>
}
