/// <reference types="vite/client" />

type InstallPrompt = Event & {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let registration: Promise<ServiceWorkerRegistration> | undefined
let workerQueued = false
let installState = { prompt: null as InstallPrompt | null, installed: false }
const changes = new EventTarget()

export function installSnapshot() { return installState }

export function subscribeInstall(listener: () => void) {
  changes.addEventListener('change', listener)
  return () => changes.removeEventListener('change', listener)
}

function publishInstall(state: typeof installState) {
  installState = state
  changes.dispatchEvent(new Event('change'))
}

export function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
}

export function isAppleMobile() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function registerFinnWorker() {
  registration ??= navigator.serviceWorker.register('/finn-push.js', { scope: '/', updateViaCache: 'none' })
    .catch((error: unknown) => { registration = undefined; throw error })
  return registration
}

export function startPwa() {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault()
    publishInstall({ prompt: event as InstallPrompt, installed: false })
  })
  window.addEventListener('appinstalled', () => publishInstall({ prompt: null, installed: true }))
}

export function queueFinnWorker() {
  if (workerQueued || registration) return
  if (!window.isSecureContext || !('serviceWorker' in navigator) || !import.meta.env.PROD) return
  workerQueued = true
  const afterLoad = () => {
    const start = () => {
      workerQueued = false
      void registerFinnWorker().catch(() => undefined)
    }
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(start, { timeout: 4000 })
    else window.setTimeout(start, 800)
  }
  if (document.readyState === 'complete') afterLoad()
  else window.addEventListener('load', afterLoad, { once: true })
}

export async function requestInstall() {
  const prompt = installState.prompt
  if (!prompt) return null
  publishInstall({ ...installState, prompt: null })
  await prompt.prompt()
  return (await prompt.userChoice).outcome
}
