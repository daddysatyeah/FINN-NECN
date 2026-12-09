import { createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { IMAGE_MAX_BYTES } from '../shared/phase-02.ts'
import type { SessionState } from '../shared/phase-02.ts'
import type { PosterDetails } from '../shared/phase-03.ts'
import { HttpError, checkBodyLength, json, matchesETag, opaqueCookie, readBody, readProfileInput, redirect, securityHeaders, setOpaqueCookie } from './http.ts'
import { isInputMediaType, normalizeImage, publicThumbnail, uuidPattern } from './providers.ts'
import type { ChallengeAction, GoogleAuth, PrivateMedia } from './providers.ts'
import { digest } from './store.ts'
import type { Store } from './store.ts'
import { cleanReportPhotos, containsPrivateText, readReportInput } from './reports.ts'
import { jsonFields, readClaim, readClaimAction, readCustody, readCustodyDecision, recoveryText, slugPattern } from './recovery-input.ts'
import { activitySection, noticeFilter, offset, readDisplay, readGraduationAvatar, readSubscription } from './activity-input.ts'
import { confirmedSolicitation, planReportReview } from './moderation-rules.ts'
import { readAppeal, readConcern } from './moderation-input.ts'
import { prepareSupportQuestion, readSupportQuestion } from './support-input.ts'
import { supportActions, supportAnswer } from './support-facts.ts'
import type { SupportProvider } from './support-provider.ts'
import type { SupportResult } from '../shared/support.ts'
import { isReviewKind, reviewActions } from '../shared/local-review.ts'
import type { ReviewDecision } from '../shared/local-review.ts'
import { heroQrSize, heroVerificationPattern } from '../shared/hero-card.ts'
import { campusInvite, campusInviteApi } from '../shared/campus-invite.ts'
import { tagCodePattern, tagFinderApi, tagFinderPath, tagLabelLimit, tagManagerApi, tagManagerPath } from '../shared/personal-tags.ts'
import type { TaggedReportAccess } from '../shared/personal-tags.ts'
import { clientAddress } from './ingress.ts'
import { openRenewal, renewalWindowMs, sealRenewal, sessionAbsoluteMs, sessionLifetimeMs } from './session-renewal.ts'

type Dependencies = {
  origin: URL
  store: Store
  google: GoogleAuth
  verifyChallenge: (token: string, action: ChallengeAction) => Promise<boolean>
  turnstileSiteKey: string
  media: PrivateMedia
  rateSecret: Buffer
  proxyKey?: Buffer
  renderClientAddress?: (request: IncomingMessage) => string
  renewalKey?: Buffer
  pushPublicKey?: string
  supportProvider?: SupportProvider
  localReview?: true
  servePage: (url: URL, request: IncomingMessage, response: ServerResponse) => Promise<void>
}

const allowedReturns = new Set(['/profile', '/lost', '/found', '/my-reports', '/notifications', '/settings', '/avatar', '/help', '/moderation', '/hero-card', tagManagerPath])
const safeReturn = (value: string | null) => value && (allowedReturns.has(value) ||
  /^\/found\?complaint=[A-Za-z0-9_-]{8,80}$/.test(value) ||
  (value.startsWith('/found?tag=') && tagCodePattern.test(value.slice('/found?tag='.length))) ||
  /^\/hero-card\/[A-Za-z0-9_-]{8,80}$/.test(value) ||
  /^\/reports\/[A-Za-z0-9_-]{8,80}\?action=(?:claim|location|review)$/.test(value)) ? value : '/profile'
const randomToken = () => randomBytes(32).toString('base64url')
type StoredImage = { storage_key: string; byte_size: number; checksum: Uint8Array }

function rejectTaggedReport(result: TaggedReportAccess | null): never {
  if (result === 'duplicate') throw new HttpError(409, 'tag_report_duplicate')
  if (result === 'busy') throw new HttpError(429, 'tag_report_busy')
  throw new HttpError(409, 'invalid_tag')
}

export function createApp(settings: Dependencies) {
  const { origin, store, google, media, verifyChallenge } = settings
  const secure = origin.protocol === 'https:'
  const resolveAddress = settings.renderClientAddress ?? ((request: IncomingMessage) => clientAddress(request, settings.proxyKey))
  const sessionName = secure ? '__Host-finn_session' : 'finn_session'
  const flowName = secure ? '__Host-finn_oauth' : 'finn_oauth'
  const pushName = secure ? '__Host-finn_push_device' : 'finn_push_device'
  let activeUploads = 0
  let activeSupportCalls = 0
  const tagRenders = new Map<string, Promise<Awaited<ReturnType<typeof import('./tag-art.ts').renderPersonalTag>>>>()

  async function rate(key: string, seconds: number, limit: number) {
    if (!await store.rate(key, seconds, limit)) throw new HttpError(429, 'rate_limited')
  }

  function addressKey(request: IncomingMessage) {
    return createHmac('sha256', settings.rateSecret).update(resolveAddress(request)).digest('hex')
  }

  async function challenge(token: unknown, action: ChallengeAction) {
    if (typeof token !== 'string' || !/^\S{1,2048}$/.test(token) || !await verifyChallenge(token, action) ||
      !await store.useChallenge(token)) throw new HttpError(400, 'challenge_invalid')
  }

  async function findSession(request: IncomingMessage) {
    const token = opaqueCookie(request, sessionName)
    return token ? store.session(token) : null
  }

  async function requireMember(request: IncomingMessage) {
    const session = await findSession(request)
    if (!session) throw new HttpError(401, 'sign_in_required')
    return session.user_id
  }

  async function answerSupport(request: IncomingMessage): Promise<SupportResult> {
    const { question, context } = await readSupportQuestion(request)
    const input = prepareSupportQuestion(question)
    const { language } = input
    const session = await findSession(request)
    await rate(`support:ask:${session?.user_id ?? addressKey(request)}`, 60, 6)
    if (input.kind === 'private') return { kind: 'faq', reason: 'private', language }
    if (input.kind === 'status') {
      const { area } = input
      if (!session || !await store.readProfile(session.user_id)) return { kind: 'sign_in', language }
      if (area === 'reports') {
        const status = await store.supportStatus(session.user_id)
        if (!status) throw new HttpError(503, 'support_status_unavailable')
        return { kind: 'status', language, area, items: status.reports.map(({ name, state, slug }) => ({ name, state, slug })) }
      }
      const page = await store.memberActivity(session.user_id, area, 0)
      if (!page) throw new HttpError(503, 'support_status_unavailable')
      return { kind: 'status', language, area, items: page.items.map(({ name, status, slug }) => ({ name, state: status, slug })) }
    }
    if (!input.words) return { kind: 'faq', reason: 'unknown', language }
    if (!settings.supportProvider || activeSupportCalls >= 2) return { kind: 'faq', reason: 'unavailable', language }
    activeSupportCalls += 1
    try {
      // All instances share this budget. Six requests leave headroom against Groq's token cap.
      if (!await store.rate('support:provider:minute', 60, 6) || !await store.rate('support:provider:day', 86_400, 40)) {
        return { kind: 'faq', reason: 'unavailable', language }
      }
      const result = await settings.supportProvider(input.words, context)
      if ('failure' in result) return { kind: 'faq', reason: 'unavailable', language }
      if (!result.facts.length) return { kind: 'faq', reason: 'unknown', language }
      return { kind: 'answer', language, text: supportAnswer(result.facts, language), context: result.facts[0],
        actions: supportActions(result.facts) }
    } finally {
      activeSupportCalls -= 1
    }
  }

  async function finishSignIn(url: URL, request: IncomingMessage, response: ServerResponse) {
    const token = opaqueCookie(request, flowName)
    setOpaqueCookie(response, flowName, '', 0, secure)
    const code = url.searchParams.get('code')
    if (!token || !code || !/^[A-Za-z0-9_-]{1,512}$/.test(code)) return redirect(response, '/profile?auth=failed')
    const flow = await store.consumeFlow(token)
    if (!flow) return redirect(response, '/profile?auth=failed')

    try {
      const identity = await google.exchange(code, flow.storage, !!settings.renewalKey)
      if (!identity || !uuidPattern.test(identity.user)) return redirect(response, '/profile?auth=failed')
      const now = Date.now()
      const expiry = Math.min(identity.expiresAt, now + sessionLifetimeMs)
      const maxAge = Math.floor((expiry - now) / 1000)
      if (!Number.isFinite(maxAge) || maxAge < 1) return redirect(response, '/profile?auth=failed')

      const next = safeReturn(flow.nextPath)
      const profile = await store.readProfile(identity.user)
      const session = randomToken()
      const renewal = settings.renewalKey && identity.refreshToken && expiry - now > renewalWindowMs ? {
        sealed: sealRenewal(settings.renewalKey, session, identity.refreshToken), hardExpiry: new Date(now + sessionAbsoluteMs),
      } : undefined
      await store.saveSession(session, identity.user, next, new Date(expiry), opaqueCookie(request, sessionName), renewal)
      setOpaqueCookie(response, sessionName, session, maxAge, secure)
      return redirect(response, profile ? next : '/profile')
    } catch {
      return redirect(response, '/profile?auth=failed')
    }
  }

  async function renewSession(request: IncomingMessage, response: ServerResponse) {
    const key = settings.renewalKey
    const renew = google.renew?.bind(google)
    if (!key || !renew) throw new HttpError(404, 'not_found')
    const token = opaqueCookie(request, sessionName)
    const existing = token && await store.session(token)
    if (!token || !existing) throw new HttpError(401, 'sign_in_required')
    await rate(`auth:renew:${existing.user_id}`, 60, 12)
    const claim = await store.claimRenewal(token, renewalWindowMs)
    if (claim.kind === 'expired') throw new HttpError(401, 'sign_in_required')
    if (claim.kind === 'disabled') return response.writeHead(204).end()
    if (claim.kind === 'pending') throw new HttpError(409, 'renewal_pending')
    if (claim.kind === 'early') return json(response, 200, { renewAt: claim.expiresAt.getTime() - renewalWindowMs })

    // A claimed refresh token never becomes available for retry, including after an uncertain provider response.
    const identity = await Promise.resolve().then(() => renew(openRenewal(key, token, claim.sealed))).catch(() => null)
    const now = Date.now()
    const expiry = identity ? Math.min(identity.expiresAt, now + sessionLifetimeMs, claim.hardExpiry.getTime()) : 0
    if (identity?.user !== claim.user || !identity.refreshToken || !Number.isFinite(expiry) ||
      (expiry < claim.hardExpiry.getTime() && expiry - now <= renewalWindowMs) ||
      expiry <= Math.max(now, existing.expires_at.getTime()) ||
      !await store.finishRenewal(token, claim.lease, sealRenewal(key, token, identity.refreshToken), new Date(expiry))) {
      await store.revokeSession(token)
      throw new HttpError(401, 'sign_in_required')
    }
    setOpaqueCookie(response, sessionName, token, Math.floor((expiry - now) / 1000), secure)
    json(response, 200, { renewAt: expiry < claim.hardExpiry.getTime() ? expiry - renewalWindowMs : null })
  }

  async function upload(request: IncomingMessage, response: ServerResponse, user: string) {
    const profile = await store.readProfile(user)
    if (profile?.restricted) throw new HttpError(403, 'account_restricted')
    if (!profile) throw new HttpError(403, 'media_write_unavailable')
    const type = request.headers['content-type'] ?? ''
    if (!isInputMediaType(type)) throw new HttpError(415, 'unsupported_image_type')
    checkBodyLength(request, IMAGE_MAX_BYTES)
    if (activeUploads >= 2) throw new HttpError(503, 'media_busy')
    activeUploads += 1
    try {
      await rate(`media:write:${user}`, 3600, 12)
      await rate('media:write', 86_400, 40)
      await challenge(request.headers['x-finn-turnstile'], 'media')
      const bytes = await normalizeImage(await readBody(request, IMAGE_MAX_BYTES), type)
      if (!bytes) throw new HttpError(400, 'invalid_image')
      const id = await stageImage(user, bytes)
      json(response, 201, { id, url: `/api/media/${id}` })
    } finally {
      activeUploads -= 1
    }
  }

  async function discardImage(user: string, id: string) {
    // Attached rows are protected even if the result of a report commit was uncertain.
    const key = await store.markMediaForDeletion(user, id)
    if (key) {
      await media.remove(key)
      await store.removeMedia(user, id)
    }
  }

  async function stageImage(user: string, bytes: Uint8Array) {
    const id = randomUUID()
    const key = `finn-phase02/${id}`
    await store.stageMedia(user, id, key, bytes)
    try {
      await media.upload(key, bytes)
      if (!await store.readyMedia(user, id)) throw new Error('Could not confirm staged media.')
      return id
    } catch {
      try {
        await store.markPendingMediaForCleanup(user, id)
        await discardImage(user, id)
      } catch {
        // The owner can retry deletion of a retained staged record.
      }
      throw new HttpError(502, 'private_upload_unavailable')
    }
  }

  async function submitReport(request: IncomingMessage, response: ServerResponse, user: string) {
    const key = request.headers['idempotency-key']
    if (typeof key !== 'string' || !uuidPattern.test(key)) throw new HttpError(400, 'invalid_submission_key')
    const profile = await store.readProfile(user)
    if (profile?.restricted) throw new HttpError(403, 'account_restricted')
    if (!profile) throw new HttpError(403, 'report_write_unavailable')
    if (activeUploads >= 2) throw new HttpError(503, 'media_busy')
    activeUploads += 1
    const staged: string[] = []
    try {
      await rate(`report:write:${user}`, 3600, 20)
      const { input, photos, hash } = await readReportInput(request)
      const existing = await store.submission(user, key, hash)
      if (existing?.kind === 'conflict') throw new HttpError(409, 'submission_conflict')
      if (existing) return json(response, 200, existing.report)
      await challenge(request.headers['x-finn-turnstile'], 'report')
      if (input.tagCode) {
        await rate(`tags:report:${user}`, 3600, 8)
        const access = await store.tagReportAccess(user, input.tagCode)
        if (access !== 'eligible') rejectTaggedReport(access)
      }
      const violation = confirmedSolicitation(input, photos.length)
      if (violation) {
        const recorded = await store.confirmSolicitation(user, key, violation)
        if (recorded === 'restricted') throw new HttpError(403, 'account_restricted')
        if (!recorded) throw new HttpError(503, 'temporarily_unavailable')
        throw new HttpError(422, 'report_content_not_allowed')
      }
      const cleaned = await cleanReportPhotos(photos)
      const review = await planReportReview(input, cleaned, profile.details)
      for (const bytes of cleaned) {
        await rate(`media:write:${user}`, 3600, 12)
        await rate('media:write', 86_400, 40)
        staged.push(await stageImage(user, bytes))
      }
      const result = await store.saveReport(user, key, hash, input, staged, review)
      if (result.kind === 'conflict') throw new HttpError(409, 'submission_conflict')
      if (result.kind === 'restricted') throw new HttpError(403, 'account_restricted')
      if (result.kind === 'invalid_link') throw new HttpError(409, 'invalid_linked_complaint')
      if (result.kind === 'tag_rejected') rejectTaggedReport(result.result)
      if (result.kind === 'saved') staged.length = 0
      json(response, result.kind === 'saved' ? 201 : 200, result.report)
    } finally {
      await Promise.allSettled(staged.map((id) => discardImage(user, id)))
      activeUploads -= 1
    }
  }

  function recoveryKey(request: IncomingMessage) {
    const key = request.headers['idempotency-key']
    if (typeof key !== 'string' || !uuidPattern.test(key)) throw new HttpError(400, 'invalid_submission_key')
    return key
  }

  function recoveryResult(response: ServerResponse, result: string | null) {
    if (result === 'not_found') throw new HttpError(404, 'not_found')
    if (result === 'forbidden') throw new HttpError(403, 'recovery_write_unavailable')
    if (result === 'invalid_link') throw new HttpError(400, 'invalid_linked_complaint')
    if (result === 'invalid_challenge') throw new HttpError(400, 'invalid_ownership_challenge')
    if (result === 'code_limited') throw new HttpError(429, result)
    if (result === 'invalid_code') throw new HttpError(400, result)
    if (result === 'code_required' || result === 'code_expired' || result === 'code_used') throw new HttpError(409, result)
    if (result === 'conflict' || result === 'dispute_blocked') throw new HttpError(409, result)
    if (!result) throw new HttpError(503, 'temporarily_unavailable')
    json(response, result === 'saved' ? 201 : 200, { result })
  }

  async function submitClaim(slug: string, request: IncomingMessage, response: ServerResponse, user: string) {
    const key = recoveryKey(request)
    const profile = await store.readProfile(user)
    if (profile?.restricted) throw new HttpError(403, 'account_restricted')
    if (!profile) throw new HttpError(403, 'recovery_write_unavailable')
    if (activeUploads >= 2) throw new HttpError(503, 'media_busy')
    activeUploads += 1
    let staged: string | null = null
    try {
      await rate(`claim:write:${user}`, 3600, 12)
      const input = await readClaim(request)
      const existing = await store.replayClaim(user, slug, key, input.hash)
      if (existing) return recoveryResult(response, existing)
      await challenge(request.headers['x-finn-turnstile'], 'claim')
      const [bytes] = await cleanReportPhotos(input.photos)
      if (bytes) {
        await rate(`media:write:${user}`, 3600, 12)
        await rate('media:write', 86_400, 40)
        staged = await stageImage(user, bytes)
      }
      const saved = await store.saveClaim(user, slug, key, input.hash, input.detail, staged, input.linked, input.challengeResponse)
      if (saved === 'saved') staged = null
      recoveryResult(response, saved)
    } finally {
      activeUploads -= 1
      if (staged) await discardImage(user, staged).catch(() => {})
    }
  }

  async function recoveryRoute(path: string, method: string, request: IncomingMessage, response: ServerResponse) {
    const [slug, resource, id, operation, extra] = path.slice('/api/me/found/'.length).split('/')
    if (!slugPattern.test(slug) || extra !== undefined) throw new HttpError(404, 'not_found')
    const user = await requireMember(request)
    if (method === 'GET' && resource === undefined) {
      await rate(`recovery:read:${user}`, 3600, 100)
      const panel = await store.recoveryPanel(user, slug)
      if (!panel) throw new HttpError(404, 'not_found')
      return json(response, 200, panel)
    }
    if (method === 'POST' && resource === 'claims' && id === undefined) return submitClaim(slug, request, response, user)
    if (method === 'POST' && resource === 'custody' && id === undefined) {
      const key = recoveryKey(request)
      const profile = await store.readProfile(user)
      if (profile?.restricted) throw new HttpError(403, 'account_restricted')
      if (!profile) throw new HttpError(403, 'recovery_write_unavailable')
      await rate(`custody:suggest:${user}`, 3600, 12)
      const { location, note } = await readCustody(request)
      if (containsPrivateText(location, profile.details)) throw new HttpError(400, 'private_custody_location')
      await challenge(request.headers['x-finn-turnstile'], 'custody')
      return recoveryResult(response, await store.suggestCustody(user, slug, key, location, note))
    }
    if (id && uuidPattern.test(id)) {
      if (method === 'GET' && resource === 'claims' && operation === 'photo') {
        const photo = await store.claimPhoto(user, slug, id)
        if (!photo) throw new HttpError(404, 'not_found')
        await rate(`media:read:${user}`, 3600, 40)
        await rate('media:read', 86_400, 120)
        return sendStoredImage(photo, response)
      }
      if (method === 'POST' && operation === 'review') {
        await rate(`recovery:action:${user}`, 3600, 30)
        if (resource === 'claims') {
          const { action, version, code } = await readClaimAction(request)
          const issued = action === 'issue_code' ? String(randomInt(0, 100_000_000)).padStart(8, '0') : null
          const number = issued ?? code
          const verifier = number ? createHmac('sha256', settings.rateSecret).update(`handover:${id}:${version}:${number}`).digest() : null
          const result = await store.actOnClaim(user, slug, id, action, version, verifier)
          return issued && result === 'code_issued' ? json(response, 200, { code: issued, expiresIn: 600 }) : recoveryResult(response, result)
        }
        if (resource === 'custody') {
          return recoveryResult(response, await store.reviewCustody(user, slug, id, await readCustodyDecision(request)))
        }
      }
    }
    throw new HttpError(404, 'not_found')
  }

  async function readStoredImage(row: StoredImage) {
    const bytes = await media.download(row.storage_key, row.byte_size)
    const checksum = digest(bytes)
    if (bytes.byteLength !== row.byte_size || !timingSafeEqual(checksum, row.checksum)) {
      throw new HttpError(502, 'private_image_unavailable')
    }
    return bytes
  }

  async function sendStoredImage(row: StoredImage, response: ServerResponse) {
    const bytes = await readStoredImage(row)
    response.writeHead(200, { 'Content-Type': 'image/webp', 'Content-Length': bytes.byteLength })
    response.end(bytes)
  }

  async function sendPublicImage(row: StoredImage, request: IncomingMessage, response: ServerResponse, thumbnail: boolean) {
    const etag = '"' + Buffer.from(row.checksum).toString('base64url') + (thumbnail ? '-thumb-v1' : '') + '"'
    // Resolve current publication in the database before reaching this function.
    // The browser must revalidate rather than keeping a stale public photo.
    const cache = { 'Cache-Control': 'private, no-cache', ETag: etag }
    await rate(`media:public:${addressKey(request)}`, 3600, 40)
    if (matchesETag(request, etag)) {
      response.writeHead(304, cache).end()
      return
    }
    await rate('media:read', 86_400, 120)
    const original = await readStoredImage(row)
    const bytes = thumbnail ? await publicThumbnail(original) : original
    response.writeHead(200, { ...cache, 'Content-Type': 'image/webp', 'Content-Length': bytes.byteLength })
    response.end(bytes)
  }

  async function mediaById(method: string, id: string, user: string, response: ServerResponse) {
    if (method === 'GET') {
      const row = await store.readMedia(user, id)
      if (!row) throw new HttpError(404, 'not_found')
      await rate(`media:read:${user}`, 3600, 40)
      await rate('media:read', 86_400, 120)
      await sendStoredImage(row, response)
      return
    }

    if (method === 'DELETE') {
      await rate(`media:delete:${user}`, 3600, 30)
      const key = await store.markMediaForDeletion(user, id)
      if (!key) throw new HttpError(404, 'not_found')
      await media.remove(key)
      await store.removeMedia(user, id)
      response.writeHead(204).end()
      return
    }
    throw new HttpError(405, 'method_not_allowed')
  }

  async function publicReport(path: string, request: IncomingMessage, response: ServerResponse, thumbnail: boolean) {
    const [slug, asset, extra] = path.slice('/api/public/reports/'.length).split('/')
    if (extra !== undefined || !slugPattern.test(slug)) throw new HttpError(404, 'not_found')
    if (asset === 'journey') {
      const journey = await store.foundJourney(slug)
      if (!journey) throw new HttpError(404, 'not_found')
      return json(response, 200, journey)
    }
    if (asset && /^photo-[0-5]$/.test(asset)) {
      const photo = await store.publicFoundPhoto(slug, Number(asset.slice(-1)))
      if (!photo) throw new HttpError(404, 'not_found')
      await sendPublicImage(photo, request, response, thumbnail)
      return
    }
    if (asset === 'photo') {
      const photo = await store.publicLostPhoto(slug)
      if (!photo) throw new HttpError(404, 'not_found')
      await rate(`media:public:${addressKey(request)}`, 3600, 40)
      await rate('media:read', 86_400, 120)
      await sendStoredImage(photo, response)
      return
    }
    const report = await store.publicDetail(slug)
    if (!report) throw new HttpError(404, 'not_found')
    if (asset === 'poster' && report.kind === 'lost' && report.recoveryState !== 'recovered' && report.recoveryState !== 'closed') {
      const photo = await store.publicLostPhoto(slug)
      const details: PosterDetails = { name: report.name, description: report.description, location: report.location,
        photoPath: photo ? `/api/public/reports/${slug}/photo` : null, publicUrl: new URL(`/reports/${slug}`, origin).href }
      json(response, 200, details)
    } else if (asset === undefined) {
      const duration = report.recoveryState === 'recovered' ? await store.recoveryDuration(slug) : null
      json(response, 200, duration === null ? report : { ...report, recoverySeconds: Number(duration) })
    } else {
      throw new HttpError(404, 'not_found')
    }
  }

  async function pushSettings(method: string, request: IncomingMessage, response: ServerResponse) {
    const device = opaqueCookie(request, pushName)
    const session = opaqueCookie(request, sessionName)
    if (method === 'GET') {
      const registered = device ? await store.pushDevice(device, session) : null
      return json(response, 200, { publicKey: settings.pushPublicKey ?? null, registered, member: !!await findSession(request) })
    }
    if (method === 'DELETE') {
      await rate(`push:device:${addressKey(request)}`, 3600, 40)
      if (device) await store.removePushDevice(device)
      setOpaqueCookie(response, pushName, '', 0, secure)
      response.writeHead(204).end()
      return
    }
    if (method !== 'PUT') throw new HttpError(405, 'method_not_allowed')
    if (!settings.pushPublicKey) throw new HttpError(503, 'push_unavailable')
    await rate(`push:device:${addressKey(request)}`, 3600, 40)
    const content = await readSubscription(request)
    const token = device ?? randomToken()
    const saved = await store.savePushDevice(token, session, content)
    if (saved === 'forbidden') throw new HttpError(403, 'push_sign_in_required')
    if (saved === 'conflict') throw new HttpError(409, 'push_device_conflict')
    if (saved !== 'saved') throw new HttpError(503, 'push_unavailable')
    setOpaqueCookie(response, pushName, token, 180 * 86400, secure)
    json(response, 200, { registered: await store.pushDevice(token, session) })
  }

  function reviewResult(response: ServerResponse, result: string | null) {
    if (result === 'pending' || result === 'withdrawn' || result === 'needs_evidence') return json(response, 200, { state: result })
    if (result === 'not_found') throw new HttpError(404, 'not_found')
    if (result === 'restricted') throw new HttpError(403, 'account_restricted')
    if (result === 'conflict') throw new HttpError(409, 'appeal_already_pending')
    throw new HttpError(503, 'temporarily_unavailable')
  }

  async function requireLocalReviewer(request: IncomingMessage) {
    if (!settings.localReview || origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1'
      || request.socket.remoteAddress !== '127.0.0.1') throw new HttpError(404, 'not_found')
    const session = await findSession(request)
    if (!session || !await store.canReviewLocally(session.user_id)) throw new HttpError(404, 'not_found')
    return session.user_id
  }

  async function localReviewRoute(path: string, method: string, request: IncomingMessage, response: ServerResponse) {
    const reviewer = await requireLocalReviewer(request)
    await rate(`local-review:${reviewer}`, 3600, 120)
    if (path === '/api/local-review' && method === 'GET') {
      return json(response, 200, await store.localReviewQueue(reviewer))
    }
    const [kind, id, operation, slot, extra] = path.slice('/api/local-review/'.length).split('/')
    if (!kind || !isReviewKind(kind) || !id || !uuidPattern.test(id) || extra !== undefined) throw new HttpError(404, 'not_found')
    if (method === 'GET' && operation === undefined) {
      const record = await store.localReviewCase(reviewer, kind, id)
      if (!record) throw new HttpError(404, 'not_found')
      return json(response, 200, record)
    }
    if (method === 'GET' && operation === 'photo' && /^[0-5]$/.test(slot ?? '')) {
      const photo = (await store.localReviewMedia(reviewer, kind, id)).find((item) => item.slot === Number(slot))
      if (!photo) throw new HttpError(404, 'not_found')
      await rate('media:read', 86_400, 120)
      return sendStoredImage(photo, response)
    }
    if (method !== 'POST' || operation !== 'decision' || slot !== undefined) throw new HttpError(404, 'not_found')
    await rate(`local-review:decision:${reviewer}`, 3600, 30)
    const key = request.headers['idempotency-key']
    const data = await jsonFields(request, 'decision,reason,reviewed,version')
    const reason = recoveryText(data.reason, 600, true)
    const decision = data.decision as ReviewDecision
    if (typeof key !== 'string' || !uuidPattern.test(key) || !reason || typeof data.reviewed !== 'boolean' ||
      !(reviewActions[kind] as readonly string[]).includes(decision) || typeof data.version !== 'number' ||
      !Number.isInteger(data.version) || data.version < 1 || data.version > 2147483647 ||
      ((decision === 'approve' || decision === 'resume_verification') && !data.reviewed)) {
      throw new HttpError(400, 'invalid_review_decision')
    }
    let verifiedCount = 0
    if (kind === 'photo' && decision === 'approve') {
      const current = await store.localReviewCase(reviewer, kind, id)
      if (current?.version === data.version && current.actions.includes('approve')) {
        for (const photo of await store.localReviewMedia(reviewer, kind, id)) {
          await rate('media:read', 86_400, 120)
          await readStoredImage(photo)
          verifiedCount++
        }
      }
    }
    const result = await store.decideLocalReview(reviewer, kind, id, key, data.version, decision, reason, verifiedCount)
    if (result === 'not_found') throw new HttpError(404, 'not_found')
    if (result === 'conflict') throw new HttpError(409, 'review_changed')
    if (result !== decision) throw new HttpError(503, 'temporarily_unavailable')
    return json(response, 200, { decision })
  }

  async function heroCardRoute(request: IncomingMessage, response: ServerResponse, url: URL, method: string) {
    const match = /^\/api\/me\/hero-card(?:\/([A-Za-z0-9_-]{8,80})(?:\/(verification|qr))?)?$/.exec(url.pathname)
    if (!match) throw new HttpError(404, 'not_found')
    const [, slug, resource] = match
    const user = await requireMember(request)
    if (slug && resource === 'verification' && (method === 'POST' || method === 'DELETE')) {
      if (method === 'POST' && (await jsonFields(request, 'consent')).consent !== true) {
        throw new HttpError(400, 'sharing_consent_required')
      }
      await rate(`hero:link:${user}`, 3600, 30)
      const code = method === 'POST' ? randomBytes(24).toString('base64url') : null
      if (!await store.setHeroVerification(user, slug, code)) throw new HttpError(404, 'not_found')
      return void response.writeHead(204).end()
    }
    if (method !== 'GET' || resource === 'verification') throw new HttpError(405, 'method_not_allowed')
    const card = await store.heroCard(user, slug ?? null)
    if (!card) throw new HttpError(404, 'not_found')
    if (resource === 'qr') {
      if (!card.verification) throw new HttpError(404, 'not_found')
      const edition = url.searchParams.get('edition') ?? 'mono'
      const format = url.searchParams.get('format') ?? 'png'
      const fullSize = url.searchParams.get('download') === '1'
      if ((edition !== 'mono' && edition !== 'blue') || (format !== 'png' && format !== 'svg')) {
        throw new HttpError(400, 'invalid_qr_options')
      }
      await rate(`hero:qr:${user}`, 3600, 90)
      const { signatureQr } = await import('./signature-qr.ts')
      const payload = new URL('/h/' + card.verification, origin).href
      const qr = await signatureQr(payload, edition, fullSize ? 1152 : heroQrSize)
      return void response.writeHead(200, {
        'Content-Type': format === 'svg' ? 'image/svg+xml' : 'image/png',
        'X-Finn-QR-Style': qr.style,
        ...(fullSize ? { 'Content-Disposition': `attachment; filename="FINN-signature-qr-${edition}.${format}"` } : {}),
      }).end(format === 'svg' ? qr.svg : qr.png)
    }
    // The exported name requires existing profile consent. The owner can also omit the item.
    const profile = await store.readProfile(user)
    const item = card.item && profile && !containsPrivateText(card.item, profile.details)
      && !/\b(?:passport|aadhaar|id card|identity card|license|licence|roll number|bank card)\b|https?:|[@\d]{6,}/iu.test(card.item)
      ? card.item : null
    return json(response, 200, { ...card, item, verification: card.verification ? new URL('/h/' + card.verification, origin).href : null })
  }

  async function manageTag(url: URL, request: IncomingMessage, response: ServerResponse, method: string) {
    const user = await requireMember(request)
    if (url.pathname === tagManagerApi) {
      if (method === 'GET') {
        await rate(`tags:list:${user}`, 3600, 120)
        const page = await store.tagPage(user, offset(url.searchParams))
        if (!page) throw new HttpError(503, 'temporarily_unavailable')
        return json(response, 200, { ...page, localPreview: campusInvite(origin).kind === 'local' })
      }
      if (method === 'POST') {
        await rate(`tags:create:${user}`, 3600, 10)
        const key = recoveryKey(request)
        const { label: raw } = await jsonFields(request, 'label')
        const label = recoveryText(raw, tagLabelLimit)
        if (!label) throw new HttpError(400, 'invalid_tag_label')
        const result = await store.createTag(user, key, label)
        if (result === 'unavailable') throw new HttpError(403, 'profile_required')
        if (result === 'limit') throw new HttpError(409, 'tag_limit')
        if (result === 'conflict') throw new HttpError(409, 'submission_conflict')
        if (result !== 'created' && result !== 'replayed') throw new HttpError(503, 'temporarily_unavailable')
        return json(response, result === 'created' ? 201 : 200, { saved: true })
      }
      throw new HttpError(405, 'method_not_allowed')
    }
    const [id, action, extra] = url.pathname.slice(tagManagerApi.length + 1).split('/')
    if (!uuidPattern.test(id) || extra !== undefined) throw new HttpError(404, 'not_found')
    if (method === 'DELETE' && action === undefined) {
      await rate(`tags:revoke:${user}`, 3600, 30)
      if (!await store.revokeTag(user, id)) throw new HttpError(404, 'not_found')
      return json(response, 200, { revoked: true })
    }
    if (method !== 'GET' || action !== 'art') throw new HttpError(404, 'not_found')
    await rate(`tags:art:${user}`, 3600, 36)
    const code = await store.tagCode(user, id)
    if (!code) throw new HttpError(404, 'not_found')
    const edition = url.searchParams.get('edition') ?? 'mono'
    const format = url.searchParams.get('format') ?? 'png'
    const style = url.searchParams.get('style') ?? 'auto'
    if ((edition !== 'mono' && edition !== 'blue') || (format !== 'png' && format !== 'svg') ||
      (style !== 'auto' && style !== 'standard' && style !== 'compact')) throw new HttpError(400, 'invalid_qr_options')
    const renderKey = JSON.stringify([user, id, code, edition, style])
    let rendering = tagRenders.get(renderKey)
    if (!rendering) {
      if (tagRenders.size >= 2) throw new HttpError(503, 'temporarily_unavailable')
      rendering = (async () => {
        await rate('tags:art:daily', 86_400, 200)
        const { renderPersonalTag } = await import('./tag-art.ts')
        return renderPersonalTag(new URL(tagFinderPath + code, origin).href, edition, style)
      })().finally(() => { tagRenders.delete(renderKey) })
      tagRenders.set(renderKey, rendering)
    }
    const art = await rendering
    if (await store.tagCode(user, id) !== code) throw new HttpError(404, 'not_found')
    response.writeHead(200, {
      'Content-Type': format === 'svg' ? 'image/svg+xml' : 'image/png',
      'X-Finn-QR-Style': art.style,
      ...(url.searchParams.get('download') === '1' ? { 'Content-Disposition': `attachment; filename="FINN-tag-${style === 'compact' ? 'compact' : edition}.${format}"` } : {}),
    }).end(format === 'svg' ? art.svg : art.png)
  }

  async function route(request: IncomingMessage, response: ServerResponse) {
    const url = new URL(request.url ?? '/', origin)
    const method = request.method ?? 'GET'
    if (url.origin !== origin.origin || request.headers.host !== origin.host) throw new HttpError(400, 'invalid_host')
    // Render health probes can come from the platform without the public edge header.
    if (settings.renderClientAddress && method === 'GET' && request.url === '/api/health') {
      return json(response, 200, { available: true })
    }
    if (settings.proxyKey || settings.renderClientAddress) resolveAddress(request)

    const path = url.pathname
    if (/^\/review\/*$/.test(path)) await requireLocalReviewer(request)
    if (path.startsWith('/h/') || path.startsWith('/api/public/hero/') || path.startsWith(tagFinderPath) ||
      path.startsWith(tagFinderApi) || path === tagManagerPath || (path === '/found' && url.searchParams.has('tag'))) {
      response.setHeader('X-Robots-Tag', 'noindex, nofollow')
    }
    if (!path.startsWith('/api/')) return settings.servePage(url, request, response)
    if (!['GET', 'HEAD'].includes(method) && request.headers.origin !== origin.origin) {
      throw new HttpError(403, 'invalid_origin')
    }

    if (method === 'GET' && path === '/api/health') {
      json(response, 200, { available: true })
    } else if (path === tagManagerApi || path.startsWith(tagManagerApi + '/')) {
      await manageTag(url, request, response, method)
    } else if (method === 'GET' && path.startsWith(tagFinderApi)) {
      await rate(`tags:scan:${addressKey(request)}`, 600, 120)
      const code = path.slice(tagFinderApi.length)
      json(response, 200, { active: tagCodePattern.test(code) && await store.tagActive(code) === true })
    } else if (method === 'GET' && path === campusInviteApi) {
      json(response, 200, campusInvite(origin))
    } else if (method === 'GET' && path === campusInviteApi + '/qr') {
      const invite = campusInvite(origin)
      if (invite.kind === 'unavailable') throw new HttpError(404, 'campus_invite_unavailable')
      const edition = url.searchParams.get('edition') ?? 'mono'
      const format = url.searchParams.get('format') ?? 'png'
      const download = url.searchParams.get('download') === '1'
      if ((edition !== 'mono' && edition !== 'blue') || (format !== 'png' && format !== 'svg')) {
        throw new HttpError(400, 'invalid_qr_options')
      }
      await rate(`campus:qr:${addressKey(request)}`, 600, 36)
      const { signatureQr } = await import('./signature-qr.ts')
      const qr = await signatureQr(invite.url, edition, download ? 1152 : heroQrSize)
      response.writeHead(200, {
        'Content-Type': format === 'svg' ? 'image/svg+xml' : 'image/png',
        'X-Finn-QR-Style': qr.style,
        ...(download ? { 'Content-Disposition': `attachment; filename="FINN-campus-${edition}.${format}"` } : {}),
      }).end(format === 'svg' ? qr.svg : qr.png)
    } else if (method === 'GET' && path.startsWith('/api/public/hero/')) {
      const code = path.slice('/api/public/hero/'.length)
      if (!heroVerificationPattern.test(code)) throw new HttpError(404, 'not_found')
      await rate(`hero:verify:${addressKey(request)}`, 600, 100)
      const verified = await store.heroVerification(code)
      if (!verified) throw new HttpError(404, 'not_found')
      json(response, 200, verified)
    } else if (path === '/api/me/hero-card' || path.startsWith('/api/me/hero-card/')) {
      await heroCardRoute(request, response, url, method)
    } else if (path === '/api/local-review' || path.startsWith('/api/local-review/')) {
      await localReviewRoute(path, method, request, response)
    } else if (method === 'GET' && path === '/api/me/moderation') {
      const user = await requireMember(request)
      await rate(`moderation:read:${user}`, 3600, 80)
      const status = await store.moderationStatus(user)
      if (!status) throw new HttpError(404, 'not_found')
      json(response, 200, status)
    } else if (method === 'POST' && path === '/api/me/moderation/concerns') {
      const user = await requireMember(request)
      await rate(`moderation:concern:${user}`, 3600, 8)
      const concern = await readConcern(request)
      reviewResult(response, await store.concernModeration(user, concern.slug, concern.reason, concern.detail))
    } else if ((method === 'POST' || method === 'DELETE') && /^\/api\/me\/moderation\/[^/]+\/appeal$/.test(path)) {
      const user = await requireMember(request)
      const id = path.split('/')[4]
      if (!uuidPattern.test(id)) throw new HttpError(404, 'not_found')
      await rate(`moderation:appeal:${user}`, 3600, 8)
      reviewResult(response, method === 'DELETE' ? await store.withdrawAppeal(user, id)
        : await store.appealModeration(user, id, await readAppeal(request)))
    } else if (method === 'DELETE' && /^\/api\/me\/reports\/[^/]+$/.test(path)) {
      const user = await requireMember(request)
      const id = path.split('/')[4]
      if (!uuidPattern.test(id)) throw new HttpError(404, 'not_found')
      await rate(`report:withdraw:${user}`, 3600, 12)
      const result = await store.withdrawReport(user, id)
      if (result === 'conflict') throw new HttpError(409, 'report_withdrawal_unavailable')
      reviewResult(response, result)
    } else if (method === 'POST' && path === '/api/support/ask') {
      json(response, 200, await answerSupport(request))
    } else if (method === 'GET' && path === '/api/me/support/reports') {
      const user = await requireMember(request)
      await rate(`support:reports:${user}`, 3600, 60)
      json(response, 200, await store.supportStatus(user))
    } else if (path === '/api/push/device') {
      await pushSettings(method, request, response)
    } else if (method === 'GET' && path === '/api/heroes') {
      json(response, 200, await store.heroes())
    } else if (method === 'GET' && path === '/api/impact') {
      await rate(`impact:${addressKey(request)}`, 3600, 100)
      json(response, 200, await store.impact())
    } else if (method === 'GET' && path === '/api/notifications') {
      const session = await findSession(request)
      json(response, 200, await store.notices(session?.user_id ?? null, noticeFilter(url.searchParams.get('filter')), offset(url.searchParams)))
    } else if (method === 'PUT' && /^\/api\/me\/notifications\/[1-9][0-9]{0,18}\/read$/.test(path)) {
      const user = await requireMember(request)
      const id = path.split('/')[4]
      if (BigInt(id) > 9223372036854775807n || !await store.readNotice(user, id)) throw new HttpError(404, 'not_found')
      response.writeHead(204).end()
    } else if (method === 'GET' && path === '/api/me/profile/overview') {
      const overview = await store.profileOverview(await requireMember(request))
      if (!overview) throw new HttpError(404, 'not_found')
      json(response, 200, overview)
    } else if (method === 'GET' && path === '/api/me/profile/avatar') {
      const token = opaqueCookie(request, sessionName)
      const session = token ? await store.session(token) : null
      const expiry = settings.renewalKey && session && token ? await store.renewalExpiry(token) : null
      json(response, 200, { avatar: session ? await store.profileAvatar(session.user_id) : null,
        ...(expiry ? { renewAt: expiry.getTime() - renewalWindowMs } : {}) })
    } else if (method === 'PUT' && path === '/api/me/profile/display') {
      const user = await requireMember(request)
      await rate(`profile:display:${user}`, 3600, 24)
      const data = await readDisplay(request)
      if (!await store.saveDisplay(user, data.avatar, data.shareHero, data.shareName)) throw new HttpError(404, 'not_found')
      response.writeHead(204).end()
    } else if (method === 'PUT' && path === '/api/me/profile/avatar') {
      const user = await requireMember(request)
      await rate(`profile:avatar:${user}`, 3600, 24)
      const { selection, shareHero, shareName } = await readGraduationAvatar(request)
      if (!await store.saveGraduationAvatar(user, selection, shareHero, shareName)) throw new HttpError(404, 'not_found')
      response.writeHead(204).end()
    } else if (method === 'GET' && path === '/api/me/activity') {
      json(response, 200, await store.memberActivity(await requireMember(request),
        activitySection(url.searchParams.get('section')), offset(url.searchParams)))
    } else if (method === 'POST' && path === '/api/auth/google') {
      await rate(`auth:start:${addressKey(request)}`, 600, 12)
      const result = await google.start(new URL('/api/auth/callback', origin).href)
      const token = randomToken()
      await store.saveFlow(token, { storage: result.storage, nextPath: safeReturn(url.searchParams.get('next')) })
      setOpaqueCookie(response, flowName, token, 300, secure)
      json(response, 200, { url: result.url })
    } else if (method === 'GET' && path === '/api/auth/callback') {
      await rate(`auth:callback:${addressKey(request)}`, 600, 24)
      await finishSignIn(url, request, response)
    } else if (method === 'POST' && path === '/api/auth/renew') {
      await renewSession(request, response)
    } else if (method === 'POST' && path === '/api/auth/logout') {
      const token = opaqueCookie(request, sessionName)
      if (token) await store.revokeSession(token)
      setOpaqueCookie(response, sessionName, '', 0, secure)
      response.writeHead(204).end()
    } else if (method === 'GET' && path === '/api/session') {
      const session = await findSession(request)
      const profile = session ? await store.readProfile(session.user_id) : null
      const state: SessionState = session ? {
        kind: 'member', profile: profile?.details ?? null, turnstileSiteKey: settings.turnstileSiteKey,
        nextPath: safeReturn(session.next_path),
        draftScope: createHmac('sha256', settings.rateSecret).update(`report-draft:${session.user_id}`).digest('base64url'),
      } : { kind: 'guest' }
      json(response, 200, state)
    } else if (method === 'PUT' && path === '/api/me/profile') {
      const user = await requireMember(request)
      await rate(`profile:write:${user}`, 3600, 12)
      const input = await readProfileInput(request)
      await challenge(input.challengeToken, 'profile')
      json(response, 200, await store.saveProfile(user, input.fullName, input.rollNumber))
    } else if (path.startsWith('/api/me/found/')) {
      await recoveryRoute(path, method, request, response)
    } else if (method === 'GET' && path === '/api/found/gallery') {
      const query = recoveryText(url.searchParams.get('q') ?? '', 100)
      const sort = url.searchParams.get('sort') ?? 'newest'
      const cursor = url.searchParams.get('cursor')
      if ((sort !== 'oldest' && sort !== 'newest') || (cursor !== null && !slugPattern.test(cursor))) {
        throw new HttpError(400, 'invalid_gallery_query')
      }
      const page = await store.foundGallery(query, sort === 'oldest', cursor)
      if (!page?.cursorValid) throw new HttpError(400, 'invalid_cursor')
      json(response, 200, page)
    } else if (method === 'GET' && path === '/api/found') {
      const cursor = url.searchParams.get('cursor')
      if (cursor !== null && !slugPattern.test(cursor)) throw new HttpError(400, 'invalid_cursor')
      json(response, 200, await store.browse(cursor))
    } else if (method === 'GET' && path.startsWith('/api/public/reports/')) {
      await publicReport(path, request, response, url.searchParams.get('size') === 'thumb')
    } else if (method === 'POST' && path === '/api/reports') {
      await submitReport(request, response, await requireMember(request))
    } else if (method === 'GET' && /^\/api\/me\/reports\/submissions\/[^/]+\/matches\/[^/]+$/.test(path)) {
      const user = await requireMember(request)
      const [, , , , , key, , slug] = path.split('/')
      if (!uuidPattern.test(key) || !slugPattern.test(slug)) throw new HttpError(404, 'not_found')
      await rate(`match:inspect:${user}`, 3600, 80)
      const result = await store.inspectMatch(user, key, slug)
      if (!result) throw new HttpError(404, 'not_found')
      json(response, 200, result)
    } else if (method === 'GET' && path.startsWith('/api/me/reports/submissions/') && path.endsWith('/matches')) {
      const user = await requireMember(request)
      const key = path.slice('/api/me/reports/submissions/'.length, -'/matches'.length)
      const result = uuidPattern.test(key) ? await store.matches(user, key) : null
      if (!result) throw new HttpError(404, 'not_found')
      json(response, 200, result)
    } else if (method === 'GET' && path.startsWith('/api/me/reports/submissions/')) {
      const user = await requireMember(request)
      const key = path.slice('/api/me/reports/submissions/'.length)
      const report = uuidPattern.test(key) ? await store.submissionReceipt(user, key) : null
      if (!report) throw new HttpError(404, 'not_found')
      json(response, 200, report)
    } else if (method === 'POST' && path === '/api/media/stage') {
      await upload(request, response, await requireMember(request))
    } else if (method === 'GET' && path === '/api/media') {
      json(response, 200, { items: await store.listMedia(await requireMember(request)) })
    } else if (path.startsWith('/api/media/')) {
      const id = path.slice('/api/media/'.length)
      if (!uuidPattern.test(id)) throw new HttpError(404, 'not_found')
      await mediaById(method, id, await requireMember(request), response)
    } else {
      throw new HttpError(404, 'not_found')
    }
  }

  return async (request: IncomingMessage, response: ServerResponse) => {
    securityHeaders(response, secure)
    try {
      await route(request, response)
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        response.destroy()
      } else if (error instanceof HttpError) {
        if (error.status === 413) {
          response.setHeader('Connection', 'close')
          request.resume()
        }
        if (error.status === 429) response.setHeader('Retry-After', '60')
        json(response, error.status, { error: error.code })
      } else {
        json(response, 503, { error: 'temporarily_unavailable' })
      }
    }
  }
}
