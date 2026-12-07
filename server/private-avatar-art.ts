import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { graduationArtwork, graduationAvatars } from '../shared/graduation-avatars.ts'
import { HttpError, json, matchesETag } from './http.ts'
import { servePage } from './static.ts'

const expected = {
  'graduate-female': '8a18123953173e339dedfe451c5aed39dac77682f252e384194e50134f0b3df4',
  'graduate-male': 'ad385e3188cf6d2d85bb7a69ae26d5546c8bb568f55635e9ccbe89ce014b9f14',
} as const

// Only the disposable loopback preview registers this provider.
export async function privateAvatarPages(sourceDir: string) {
  if (!isAbsolute(sourceDir)) throw new Error('Use an absolute path for the private artwork directory.')
  const root = await realpath(sourceDir)
  const project = await realpath(fileURLToPath(new URL('../', import.meta.url)))
  const fromProject = relative(project, root)
  if (!isAbsolute(fromProject) && fromProject !== '..' && !fromProject.startsWith('..' + sep)) {
    throw new Error('Private avatar artwork must be stored outside the project.')
  }
  const files = new Map(await Promise.all(graduationAvatars.map(async ({ id }) => {
    const data = await readFile(join(root, id + '.png'))
    const hash = createHash('sha256').update(data).digest('hex')
    if (hash !== expected[id]) throw new Error('Private artwork does not match the selected avatar.')
    return [graduationArtwork(id), { data, etag: '"' + hash + '"' }] as const
  })))

  const pages: typeof servePage = async (url, request, response) => {
    const path = url.pathname
    if (!path.startsWith('/avatar-art/')) return servePage(url, request, response)
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1'
      || !['127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')
      || (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin')) {
      throw new HttpError(404, 'not_found')
    }
    if (request.method !== 'GET' && request.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed')
    if (path === '/avatar-art/inventory' && request.method === 'GET') return json(response, 200, { enabled: true })
    const file = files.get(path)
    if (!file) throw new HttpError(404, 'not_found')
    const headers = { 'Cache-Control': 'private, max-age=3600', 'Cross-Origin-Resource-Policy': 'same-origin', ETag: file.etag }
    if (matchesETag(request, file.etag)) return void response.writeHead(304, headers).end()
    response.writeHead(200, { ...headers, 'Content-Type': 'image/png', 'Content-Length': file.data.length })
      .end(request.method === 'HEAD' ? undefined : file.data)
  }
  return pages
}
