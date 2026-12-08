import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { PublicReport } from '../shared/phase-02.ts'
import type { CampusImpact, GalleryItem, Journey } from '../shared/phase-05.ts'
import type { Hero } from '../shared/phase-06.ts'
import { HttpError, json, securityHeaders } from './http.ts'
import { servePage } from './static.ts'

type Exhibit = { item: GalleryItem; report: PublicReport; journey: Journey }
type Snapshot = { exhibits: Exhibit[]; heroes: Hero[]; impact: CampusImpact }

const data = new URL('../seminar-data/', import.meta.url)
const html = await readFile(new URL('../dist/index.html', import.meta.url), 'utf8')
if (!html.includes('<meta name="finn-build-mode" content="seminar">')) {
  throw new Error('Build the read-only app with npm run build -- --mode seminar.')
}
const snapshot: Snapshot = JSON.parse(await readFile(new URL('snapshot.json', data), 'utf8'))
const credits = await readFile(new URL('credits.html', data))
const reports = new Map<string, Exhibit>()
const images = new Map<string, Buffer>()

for (const exhibit of snapshot.exhibits) {
  const { item, report, journey } = exhibit
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(item.slug) || item.slug !== report.slug ||
      report.kind !== 'found' || reports.has(item.slug) || journey.photos.join(',') !== '0') {
    throw new Error('Invalid seminar exhibit.')
  }
  reports.set(item.slug, exhibit)
  for (const size of ['full', 'thumb']) {
    images.set(`${item.slug}:${size}`, await readFile(new URL(`${item.slug}-${size}.webp`, data)))
  }
}

const port = Number(process.env.PORT ?? 4230)
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid seminar PORT.')
const container = Boolean(process.env.K_SERVICE) || process.env.FINN_SEMINAR_CONTAINER === '1'

async function serve(request: IncomingMessage, response: ServerResponse) {
  securityHeaders(response, Boolean(process.env.K_SERVICE))
  // This entry point has no authenticated sessions, provider configuration, or write routes.
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD')
    throw new HttpError(405, 'read_only_showcase')
  }
  if (!request.url?.startsWith('/') || request.url.startsWith('//')) throw new HttpError(400, 'bad_request')
  const url = new URL(request.url, 'http://localhost')
  const path = url.pathname
  if (path === '/api/health') return json(response, 200, { status: 'ok', mode: 'read-only-showcase' })
  if (path === '/api/session') return json(response, 200, { kind: 'guest' })
  if (path === '/api/heroes') return json(response, 200, snapshot.heroes.filter(hero => Date.parse(hero.expiresAt) > Date.now()))
  if (path === '/api/impact') return json(response, 200, snapshot.impact)
  if (path === '/api/found/gallery') {
    const query = (url.searchParams.get('q') ?? '').slice(0, 100).toLowerCase().trim()
    const items = snapshot.exhibits
      .filter(({ report }) => [report.name, report.description, report.location, report.custody].join(' ').toLowerCase().includes(query))
      .map(({ item }) => item)
    if (url.searchParams.get('sort') === 'oldest') items.reverse()
    return json(response, 200, { items, total: items.length, nextCursor: null, cursorValid: !url.searchParams.has('cursor') })
  }
  if (path === '/seminar-photos') {
    return response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(credits)
  }
  const [, slug, part] = /^\/api\/public\/reports\/([A-Za-z0-9_-]{8,80})(?:\/(journey|photo-0))?$/.exec(path) ?? []
  const exhibit = slug ? reports.get(slug) : undefined
  if (exhibit) {
    if (part === 'journey') return json(response, 200, exhibit.journey)
    if (part === 'photo-0') {
      const image = images.get(`${slug}:${url.searchParams.get('size') === 'thumb' ? 'thumb' : 'full'}`)
      return response.writeHead(200, { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=3600' }).end(image)
    }
    return json(response, 200, exhibit.report)
  }
  if (path.startsWith('/api/') || path === '/api') throw new HttpError(404, 'not_found')
  await servePage(url, request, response)
}

const server = createServer({ headersTimeout: 8000, requestTimeout: 15000 }, (request, response) => {
  void serve(request, response).catch((error: unknown) => {
    if (response.headersSent) return response.destroy()
    if (error instanceof HttpError) json(response, error.status, { error: error.code })
    else json(response, 500, { error: 'showcase_unavailable' })
  })
})
server.listen(port, container ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`FINN read-only seminar showcase is listening on port ${port}.`)
})
