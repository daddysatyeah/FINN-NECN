import type { IncomingMessage, ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { HttpError, matchesETag } from './http.ts'
import { campusInvite } from '../shared/campus-invite.ts'

const assetMime: Record<string, string> = {
  css: 'text/css; charset=utf-8',
  js: 'application/javascript; charset=utf-8',
  woff2: 'font/woff2',
  txt: 'text/plain; charset=utf-8',
  png: 'image/png',
  webp: 'image/webp',
  jpg: 'image/jpeg',
  webmanifest: 'application/manifest+json; charset=utf-8',
}

export async function servePage(url: URL, request: IncomingMessage, response: ServerResponse, configuredOrigin?: URL) {
  if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed')
  const path = url.pathname
  if (path.startsWith('/avatar-art/')) throw new HttpError(404, 'not_found')
  const fingerprinted = /^\/assets\/[A-Za-z0-9_-]+-[A-Za-z0-9_-]{8}\.(?:js|css)$/.test(path)
  const asset = fingerprinted || /^\/(?:home-objects\/(?:airpods-pro|sony-headphones|blue-iphone|silver-smartwatch|black-calculator|ice-blue-water-bottle)\.webp|gallery-demo\/[0-9]+\.jpg|avatars\/graduate-(?:male|female)\.webp|fonts\/(?:plus-jakarta-sans-latin\.woff2|OFL\.txt)|finn-push\.js|manifest\.webmanifest|icons\/finn-(?:192|512|maskable-192|maskable-512)\.png)$/.test(path)
  if (!asset && !/^\/[A-Za-z0-9/_-]*$/.test(path)) throw new HttpError(404, 'not_found')

  const filename = asset ? path.slice(1) : 'index.html'
  const file = new URL('../dist/' + filename, import.meta.url)
  const acceptsBrotli = request.headers['accept-encoding']?.split(',').some((value) => {
    const [encoding, ...params] = value.trim().split(';')
    const weight = params.map(part => part.trim()).find(part => part.toLowerCase().startsWith('q='))
    return encoding.toLowerCase() === 'br' && (!weight || Number(weight.slice(2)) > 0)
  })
  const compressed = fingerprinted && acceptsBrotli
    ? await readFile(new URL(file.href + '.br')).catch(() => undefined) : undefined
  const bytes = compressed ?? await readFile(file)
    .catch(() => { throw new HttpError(404, 'not_found') })
  const invite = !asset && path === '/' && configuredOrigin ? campusInvite(configuredOrigin) : null
  const buffer = invite?.kind === 'public' ? Buffer.from(bytes.toString('utf8').replace('</head>', [
    `<link rel="canonical" href="${invite.url}">`,
    `<meta property="og:url" content="${invite.url}">`,
    `<meta property="og:image" content="${invite.url}icons/finn-512.png">`,
    '</head>',
  ].join('\n'))) : bytes
  const extension = filename.split('.').at(-1) ?? ''
  const etag = '"' + createHash('sha256').update(buffer).digest('base64url') + '"'
  const headers = {
    'Content-Type': asset ? assetMime[extension] : 'text/html; charset=utf-8',
    'Cache-Control': fingerprinted ? 'public, max-age=31536000, immutable'
      : extension === 'woff2' ? 'public, max-age=86400'
        : asset && path !== '/finn-push.js' ? 'public, max-age=3600' : 'no-cache',
    ETag: etag,
    ...(fingerprinted ? { Vary: 'Accept-Encoding' } : {}),
    ...(compressed ? { 'Content-Encoding': 'br' } : {}),
  }
  if (matchesETag(request, etag)) {
    response.writeHead(304, headers).end()
    return
  }
  response.writeHead(200, { ...headers, 'Content-Length': buffer.length })
  response.end(request.method === 'HEAD' ? undefined : buffer)
}
