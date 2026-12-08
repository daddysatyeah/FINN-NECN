export function renderRuntime(env: NodeJS.ProcessEnv) {
  if (env.RENDER !== 'true') return undefined
  if (env.RENDER_SERVICE_TYPE !== 'web' || env.RENDER_CPU_COUNT !== '0.15') {
    const type = ['web', 'pserv', 'cron', 'worker', 'static'].includes(env.RENDER_SERVICE_TYPE ?? '') ? env.RENDER_SERVICE_TYPE : env.RENDER_SERVICE_TYPE === undefined ? 'missing' : 'unexpected'
    const cpu = /^\d{1,3}(?:\.\d{1,6})?$/.test(env.RENDER_CPU_COUNT ?? '') ? env.RENDER_CPU_COUNT : env.RENDER_CPU_COUNT === undefined ? 'missing' : 'unexpected'
    throw new Error(`The Render ingress configuration requires a Free web service. (service type: ${type}; CPU count: ${cpu})`)
  }
  const portText = env.PORT ?? '10000'
  const port = Number(portText)
  if (!/^\d{1,5}$/.test(portText) || port < 1 || port > 65535 || [18012, 18013, 19099].includes(port)) {
    throw new Error('Render PORT must be a valid, unreserved listening port.')
  }
  const publicOrigin = env.RENDER_EXTERNAL_URL ?? ''
  if (!/^https:\/\/[a-z0-9][a-z0-9-]*\.onrender\.com\/?$/.test(publicOrigin)) {
    throw new Error('Render requires its assigned HTTPS onrender.com origin.')
  }
  const origin = new URL(publicOrigin)
  if (env.FINN_APP_ORIGIN && ![origin.origin, origin.href].includes(env.FINN_APP_ORIGIN)) {
    throw new Error('FINN_APP_ORIGIN must match the assigned Render HTTPS origin.')
  }
  if (env.FINN_TRUSTED_PROXY_KEY) {
    throw new Error('Unset FINN_TRUSTED_PROXY_KEY when using Render public ingress.')
  }
  return { port, origin }
}

export function rejectRenderTestKeys(siteKey: string, secret: string) {
  if ([siteKey, secret].some(value => /^[123]x0{10,}[A-Z]{2}$/.test(value))) {
    throw new Error('Render requires a Managed Turnstile widget with live credentials.')
  }
}
