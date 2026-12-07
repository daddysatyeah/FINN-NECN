import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import type { Profile, PublicFoundPage, PublicReport } from '../shared/phase-02.ts'
import { publicSubmissionFields, reportSlugPattern } from '../shared/phase-03.ts'
import type { PublicationState, ReportInput, ReportKind, ReportReceipt } from '../shared/phase-03.ts'
import type { MatchInspection, MatchMode, MatchStatus, SuggestedItem } from '../shared/phase-04.ts'
import type { CampusImpact, GalleryPage, Journey, RecoveryPanel } from '../shared/phase-05.ts'
import type { ActivityPage, ActivitySection, AvatarConfig, Hero, NoticeFilter, NoticePage, ProfileOverview, PushPreferences } from '../shared/phase-06.ts'
import type { GraduationAvatar } from '../shared/graduation-avatars.ts'
import type { HeroCard, HeroVerification } from '../shared/hero-card.ts'
import type { ConcernReason, ModerationStatus, ReportHold, SupportStatus } from '../shared/phase-07.ts'
import type { ReviewCase, ReviewDecision, ReviewKind, ReviewSummary } from '../shared/local-review.ts'
import type { TagPage, TaggedReportAccess } from '../shared/personal-tags.ts'
import { measure, textMatches, validSignals } from './matching/rank.ts'
import { ownerPhotoReview } from './matching/policy.ts'

export interface Sql {
  query<Row extends Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: Row[] }>
}

export interface Database {
  transaction<Result>(work: (sql: Sql) => Promise<Result>): Promise<Result>
}

type Role = 'finn_guest' | 'finn_member' | 'finn_service' | 'finn_matcher' | 'finn_push' | 'finn_moderation_worker' | 'finn_local_reviewer'
type ProfileRow = { full_name: string; roll_number: string; restricted: boolean }
type ReportRow = {
  public_slug: string
  kind: PublicReport['kind']
  name: string | null
  description: string | null
  location: string | null
  custody: string | null
  recovery_state: PublicReport['recoveryState']
  created_at: Date
}
type MediaRow = {
  id: string
  storage_key: string
  byte_size: number
  checksum: Uint8Array
  state: 'pending' | 'ready' | 'attached' | 'delete_pending'
}
type ReceiptRow = { kind: ReportKind; publication_state: PublicationState; created_at: Date; public_slug: string; linked?: string | null }
type SubmissionRow = ReceiptRow & { request_hash: Uint8Array }
type SubmissionResult = { kind: 'saved' | 'replay'; report: ReportReceipt } | { kind: 'conflict' }
type ReportSaveResult = SubmissionResult | { kind: 'restricted' } | { kind: 'invalid_link' } | { kind: 'tag_rejected'; result: TaggedReportAccess }
type TextCandidate = { slug: string; name: string | null; description: string | null }
type MatchRow = {
  lost_name: string | null; lost_description: string | null; state: string
  source_mode: MatchMode | null
  candidates: (SuggestedItem & { mode: MatchMode; decision: 'manual_review' | 'photo_candidate' })[]
  fallback_pool: TextCandidate[]
}

export type OAuthFlow = { storage: Record<string, string>; nextPath: string }
export type Session = { user_id: string; next_path: string; expires_at: Date }
type RenewalRow = { sealed_token: string | null; hard_expiry: Date }

export function digest(value: string | Uint8Array) {
  return createHash('sha256').update(value).digest()
}

const publicColumns = 'public_slug, kind, name, description, location, custody, recovery_state, created_at'

function publicReport(row: ReportRow): PublicReport {
  return {
    slug: row.public_slug, kind: row.kind, name: row.name, description: row.description,
    location: row.location, custody: row.custody, recoveryState: row.recovery_state,
    createdAt: row.created_at.toISOString(),
  }
}

function profile(row: ProfileRow): Profile {
  return { fullName: row.full_name, rollNumber: row.roll_number, campusVerified: false }
}

function receipt(row: ReceiptRow): ReportReceipt {
  return {
    kind: row.kind, publicationState: row.publication_state, createdAt: row.created_at.toISOString(),
    ...(row.publication_state === 'published' ? { publicSlug: row.public_slug } : {}),
    ...(row.linked ? { linkedComplaint: row.linked } : {}),
  }
}

async function savedSubmission(sql: Sql, user: string, key: string) {
  const { rows } = await sql.query<SubmissionRow>(`select r.kind, r.publication_state, r.created_at, r.public_slug, s.request_hash,
    case when r.kind='found' then finn.own_found_complaint(r.id) end as linked
    from finn.report_submissions s join finn.reports r on r.id = s.report_id
    where s.actor_id = $1 and s.idempotency_key = $2`, [user, key])
  return rows[0] ?? null
}

function replay(row: SubmissionRow, hash: Uint8Array): SubmissionResult {
  return timingSafeEqual(row.request_hash, hash) ? { kind: 'replay', report: receipt(row) } : { kind: 'conflict' }
}

export function scopedTransaction<Result>(db: Database, role: Role, work: (sql: Sql) => Promise<Result>, actor?: string) {
  return db.transaction(async (sql) => {
    await sql.query(`set local role ${role}`)
    if (actor) await sql.query("select set_config('finn.actor_id', $1, true)", [actor])
    return work(sql)
  })
}

export function createStore(db: Database) {
  const as = <Result>(role: Role, work: (sql: Sql) => Promise<Result>, actor?: string) => scopedTransaction(db, role, work, actor)
  const value = <T>(role: Role, query: string, params: unknown[], actor?: string) =>
    as(role, async (sql) => (await sql.query<{ result: T | null }>(query, params)).rows[0]?.result ?? null, actor)
  const image = (role: Role, query: string, params: unknown[], actor?: string) =>
    as(role, async (sql) => (await sql.query<Pick<MediaRow, 'storage_key' | 'byte_size' | 'checksum'>>(query, params)).rows[0] ?? null, actor)
  return {
    saveFlow(token: string, flow: OAuthFlow) {
      return as('finn_service', async (sql) => {
        await sql.query('delete from finn.oauth_flows where expires_at <= now()')
        await sql.query(`insert into finn.oauth_flows (id_hash, verifier_storage, next_path, expires_at)
          values ($1, $2::jsonb, $3, now() + interval '5 minutes')`,
        [digest(token), JSON.stringify(flow.storage), flow.nextPath])
      })
    },
    consumeFlow(token: string) {
      return as('finn_service', async (sql) => {
        const { rows } = await sql.query<{ verifier_storage: Record<string, string>; next_path: string; valid: boolean }>(
          `delete from finn.oauth_flows where id_hash = $1
            returning verifier_storage, next_path, expires_at > now() as valid`, [digest(token)])
        const row = rows[0]
        return row?.valid ? { storage: row.verifier_storage, nextPath: row.next_path } : null
      })
    },
    saveSession(token: string, user: string, nextPath: string, expiresAt: Date, previousToken: string | null,
      renewal?: { sealed: string; hardExpiry: Date }) {
      return as('finn_service', async (sql) => {
        const hash = digest(token)
        await sql.query('delete from finn.sessions where expires_at <= now() or id_hash = $1',
          [previousToken ? digest(previousToken) : null])
        await sql.query('insert into finn.sessions (id_hash, user_id, next_path, expires_at) values ($1, $2, $3, $4)',
          [hash, user, nextPath, expiresAt.toISOString()])
        if (renewal) await sql.query('insert into finn.session_renewals (session_hash, sealed_token, hard_expiry) values ($1, $2, $3)',
          [hash, renewal.sealed, renewal.hardExpiry.toISOString()])
      })
    },
    session(token: string) {
      return as('finn_service', async (sql) => {
        const { rows } = await sql.query<Session>(`select user_id, next_path, expires_at
          from finn.sessions where id_hash = $1 and expires_at > now()`, [digest(token)])
        return rows[0] ?? null
      })
    },
    revokeSession(token: string) {
      return as('finn_service', (sql) => sql.query('delete from finn.sessions where id_hash = $1', [digest(token)]))
    },
    renewalExpiry(token: string) {
      return as('finn_service', async (sql) => {
        const { rows } = await sql.query<{ expires_at: Date }>(`select s.expires_at from finn.sessions s
          join finn.session_renewals r on r.session_hash=s.id_hash
          where s.id_hash=$1 and s.expires_at>now() and s.expires_at<r.hard_expiry`, [digest(token)])
        return rows[0]?.expires_at ?? null
      })
    },
    claimRenewal(token: string, windowMs: number) {
      return as('finn_service', async (sql) => {
        const hash = digest(token)
        const session = (await sql.query<Session>(`select user_id, next_path, expires_at from finn.sessions
          where id_hash=$1 and expires_at>now() for update`, [hash])).rows[0]
        if (!session) return { kind: 'expired' } as const
        const row = (await sql.query<RenewalRow>('select sealed_token, hard_expiry from finn.session_renewals where session_hash=$1', [hash])).rows[0]
        if (!row || row.hard_expiry <= session.expires_at) return { kind: 'disabled' } as const
        if (!row.sealed_token) return { kind: 'pending' } as const
        if (session.expires_at.getTime() > Date.now() + windowMs) return { kind: 'early', expiresAt: session.expires_at } as const
        const lease = randomUUID()
        // Consume before I/O so a lost response or crashed process cannot replay the provider token.
        await sql.query('update finn.session_renewals set sealed_token=null, lease_id=$2 where session_hash=$1', [hash, lease])
        return { kind: 'claimed', user: session.user_id, sealed: row.sealed_token, hardExpiry: row.hard_expiry, lease } as const
      })
    },
    finishRenewal(token: string, lease: string, sealed: string, expiresAt: Date) {
      return as('finn_service', async (sql) => {
        const hash = digest(token)
        const parent = await sql.query(`select 1 from finn.sessions where id_hash=$1
          and expires_at>now() and expires_at<$2 for update`, [hash, expiresAt.toISOString()])
        if (!parent.rows.length) return false
        const updated = await sql.query(`update finn.session_renewals set sealed_token=$3, lease_id=null
          where session_hash=$1 and lease_id=$2 and hard_expiry>=$4 returning session_hash`, [hash, lease, sealed, expiresAt.toISOString()])
        if (!updated.rows.length) return false
        await sql.query('update finn.sessions set expires_at=$2 where id_hash=$1', [hash, expiresAt.toISOString()])
        return true
      })
    },
    rate(key: string, seconds: number, limit: number) {
      return as('finn_service', async (sql) => {
        await sql.query('delete from finn.rate_counters where expires_at <= now()')
        const { rows } = await sql.query(`insert into finn.rate_counters (counter_key, window_start, expires_at, hits)
          select $1, w, to_timestamp((w + 1) * $2::int), 1
          from (select floor(extract(epoch from statement_timestamp()) / $2::int)::bigint as w) as bucket
          on conflict (counter_key, window_start) do update
            set hits = finn.rate_counters.hits + 1 where finn.rate_counters.hits < $3::int
          returning hits`, [key, seconds, limit])
        return rows.length === 1
      })
    },
    useChallenge(token: string) {
      return as('finn_service', async (sql) => {
        await sql.query('delete from finn.used_challenges where expires_at <= now()')
        const { rows } = await sql.query(`insert into finn.used_challenges (token_hash, expires_at)
          values ($1, now() + interval '5 minutes') on conflict do nothing returning token_hash`, [digest(token)])
        return rows.length === 1
      })
    },
    readProfile(user: string) {
      return as('finn_member', async (sql) => {
        const { rows } = await sql.query<ProfileRow>(`select full_name, roll_number,
          coalesce(restricted_until > now(), false) as restricted from finn.profiles`)
        return rows[0] ? { details: profile(rows[0]), restricted: rows[0].restricted } : null
      }, user)
    },
    profileOverview(user: string) {
      return value<ProfileOverview>('finn_member', 'select finn.profile_overview() as result', [], user)
    },
    profileAvatar(user: string) {
      return value<GraduationAvatar>('finn_member', "select finn.profile_overview()->'avatar'->>'graduate' as result", [], user)
    },
    saveDisplay(user: string, config: AvatarConfig, shareHero: boolean, shareName: boolean) {
      return value<boolean>('finn_member', 'select finn.save_profile_display($1,$2,$3,$4,$5,$6,$7) as result',
        [config.skin, config.hair, config.glasses, config.outfit, config.background, shareHero, shareName], user)
    },
    saveGraduationAvatar(user: string, selection: GraduationAvatar | null, shareHero: boolean, shareName: boolean) {
      return value<boolean>('finn_member', 'select finn.save_graduation_avatar($1,$2,$3) as result', [selection, shareHero, shareName], user)
    },
    memberActivity(user: string, section: ActivitySection, offset: number) {
      return value<ActivityPage>('finn_member', 'select finn.member_activity($1,$2) as result', [section, offset], user)
    },
    heroes() {
      return value<Hero[]>('finn_guest', 'select finn.campus_heroes() as result', [])
    },
    heroCard(user: string, slug: string | null) {
      return value<HeroCard>('finn_member', 'select finn.hero_card($1) as result', [slug], user)
    },
    setHeroVerification(user: string, slug: string, code: string | null) {
      return value<boolean>('finn_member', 'select finn.set_hero_verification($1,$2) as result', [slug, code], user)
    },
    heroVerification(code: string) {
      return value<HeroVerification>('finn_guest', 'select finn.hero_verification($1) as result', [code])
    },
    notices(user: string | null, filter: NoticeFilter, offset: number) {
      return user ? value<NoticePage>('finn_member', 'select finn.member_notices($1,$2) as result', [filter, offset], user)
        : value<NoticePage>('finn_guest', 'select finn.public_notices($1,$2) as result', [filter, offset])
    },
    readNotice(user: string, id: string) {
      return value<boolean>('finn_member', 'select finn.read_notice($1) as result', [id], user)
    },
    pushDevice(device: string, session: string | null) {
      return value<PushPreferences>('finn_service', 'select finn.push_device_status($1,$2) as result',
        [digest(device), session ? digest(session) : null])
    },
    savePushDevice(device: string, session: string | null, data: {
      endpoint: string; p256dh: string; auth: string; campus: boolean; private: boolean; expiry: Date | null
    }) {
      return value<string>('finn_service', 'select finn.save_push_device($1,$2,$3,$4,$5,$6,$7,$8) as result',
        [digest(device), session ? digest(session) : null, data.endpoint, data.p256dh, data.auth, data.campus, data.private, data.expiry])
    },
    removePushDevice(device: string) {
      return value('finn_service', 'select finn.remove_push_device($1) as result', [digest(device)])
    },
    saveProfile(user: string, fullName: string, rollNumber: string) {
      return as('finn_member', async (sql) => {
        const { rows } = await sql.query<ProfileRow>(`insert into finn.profiles (user_id, full_name, roll_number)
          values ($1, $2, $3) on conflict (user_id) do update
          set full_name = excluded.full_name, roll_number = excluded.roll_number
          returning full_name, roll_number`, [user, fullName, rollNumber])
        return profile(rows[0])
      }, user)
    },
    browse(cursor: string | null) {
      return as('finn_guest', async (sql): Promise<PublicFoundPage> => {
        const { rows } = await sql.query<ReportRow>(`select ${publicColumns}
          from finn.reports where kind = 'found' and ($1::text is null or (created_at, public_slug) <
            (select created_at, public_slug from finn.reports where public_slug = $1 and kind = 'found'))
          order by created_at desc, public_slug desc limit 21`, [cursor])
        return { items: rows.slice(0, 20).map(publicReport), nextCursor: rows.length === 21 ? rows[19].public_slug : null }
      })
    },
    publicDetail(slug: string) {
      return as('finn_guest', async (sql) => {
        const { rows } = await sql.query<ReportRow>(`select ${publicColumns}
          from finn.reports where public_slug = $1`, [slug])
        return rows[0] ? publicReport(rows[0]) : null
      })
    },
    publicLostPhoto(slug: string) {
      return as('finn_guest', async (sql) => {
        const { rows } = await sql.query<Pick<MediaRow, 'storage_key' | 'byte_size' | 'checksum'>>(
          'select storage_key, byte_size, checksum from finn.public_lost_photo($1)', [slug])
        return rows[0] ?? null
      })
    },
    foundGallery(search: string, oldest: boolean, cursor: string | null) {
      return value<GalleryPage>('finn_guest', 'select finn.found_gallery($1,$2,$3) as result', [search, oldest, cursor])
    },
    foundJourney(slug: string) {
      return value<Journey>('finn_guest', 'select finn.found_journey($1) as result', [slug])
    },
    recoveryDuration(slug: string) {
      return value<string | number>('finn_guest', 'select finn.recovery_duration($1) as result', [slug])
    },
    impact() {
      return value<CampusImpact>('finn_guest', 'select finn.campus_impact() as result', [])
    },
    publicFoundPhoto(slug: string, ordinal: number) {
      return image('finn_guest', 'select * from finn.public_found_photo($1,$2)', [slug, ordinal])
    },
    recoveryPanel(user: string, slug: string) {
      return value<RecoveryPanel>('finn_member', 'select finn.recovery_details($1) as result', [slug], user)
    },
    claimPhoto(user: string, slug: string, claim: string) {
      return image('finn_member', 'select * from finn.claim_photo($1,$2)', [slug, claim], user)
    },
    replayClaim(user: string, slug: string, key: string, hash: Uint8Array) {
      return value<string>('finn_member', 'select finn.claim_replay($1,$2,$3) as result', [slug, key, hash], user)
    },
    saveClaim(user: string, slug: string, key: string, hash: Uint8Array, detail: string, photo: string | null,
      lost: string | null, response: string) {
      return value<string>('finn_member', 'select finn.submit_claim_with_response($1,$2,$3,$4,$5,$6,$7) as result',
        [slug, key, hash, detail || null, photo, lost, response || null], user)
    },
    actOnClaim(user: string, slug: string, claim: string, action: string, version: number, code: Uint8Array | null) {
      if (action === 'withdraw') return value<string>(
        'finn_member', 'select finn.withdraw_claim($1,$2,$3) as result', [slug, claim, version], user)
      return value<string>('finn_member', 'select finn.handover_with_code($1,$2,$3,$4,$5) as result', [slug, claim, action, version, code], user)
    },
    suggestCustody(user: string, slug: string, key: string, location: string, note: string) {
      return value<string>('finn_member', 'select finn.submit_custody($1,$2,$3,$4) as result', [slug, key, location, note], user)
    },
    reviewCustody(user: string, slug: string, suggestion: string, action: string) {
      return value<string>('finn_member', 'select finn.review_custody($1,$2,$3) as result', [slug, suggestion, action], user)
    },
    submission(user: string, key: string, hash: Uint8Array) {
      return as('finn_member', async (sql) => {
        const report = await savedSubmission(sql, user, key)
        return report ? replay(report, hash) : null
      }, user)
    },
    submissionReceipt(user: string, key: string) {
      return as('finn_member', async (sql) => {
        const report = await savedSubmission(sql, user, key)
        return report ? receipt(report) : null
      }, user)
    },
    matches(user: string, key: string) {
      return as('finn_member', async (sql): Promise<MatchStatus | null> => {
        const { rows } = await sql.query<MatchRow>('select * from finn.own_report_matching($1)', [key])
        const row = rows[0]
        if (!row) return null
        const validSlug = (slug: string) => typeof slug === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(slug)
        const review = row.source_mode === 'text-to-image'
        const photo = !!row.source_mode && ownerPhotoReview(row.source_mode)
        if (row.state === 'ready' && (review || photo)) {
          const decision = review ? 'manual_review' : 'photo_candidate'
          const items = row.candidates.filter((item) => item.mode === row.source_mode && item.decision === decision &&
            validSlug(item.slug) && typeof item.name === 'string' &&
            Array.isArray(item.evidence) && item.evidence.length <= 4 &&
            item.evidence.every((line) => typeof line === 'string' && line.length <= 180))
            .map(({ slug, name, evidence }) => ({ slug, name, evidence }))
          return { state: 'ready', mode: review ? 'semantic-review' : 'photo-review', items }
        }
        const input = `${row.lost_name ?? ''} ${row.lost_description ?? ''}`.trim()
        const items = textMatches(input, row.fallback_pool.filter(({ slug, name }) => validSlug(slug) && typeof name === 'string'))
          .map(({ slug, name }) => ({ slug, name: name!, evidence: ['The report text contains shared words.'] }))
        return { state: 'unavailable', mode: input ? 'text-only' : 'none', items }
      }, user)
    },
    async inspectMatch(user: string, key: string, slug: string): Promise<MatchInspection | null> {
      const row = await value<{
        lostName: string | null; lostSlug: string; lostPhoto: boolean | null; foundName: string; foundPhoto: number | null
        lostSignals: unknown; foundSignals: unknown; evidence: unknown; mode: MatchMode
      }>('finn_member', 'select finn.inspect_matching_candidate($1,$2) as result', [key, slug], user)
      if (!row || !validSignals(row.lostSignals) || !validSignals(row.foundSignals) ||
        !reportSlugPattern.test(row.lostSlug) || typeof row.foundName !== 'string' ||
        (row.mode !== 'text-to-image' && !ownerPhotoReview(row.mode))) return null
      const signals = measure(row.lostSignals, row.foundSignals)
      if (!signals || signals.mode !== row.mode) return null
      const evidence = Array.isArray(row.evidence) ? row.evidence.filter((line): line is string =>
        typeof line === 'string' && line.length <= 180).slice(0, 4) : []
      const differences = []
      if (signals.hueConflict || signals.reportedHueConflict) differences.push('Prominent photo colours differ from each other or from the colour described.')
      if (signals.itemTypeConflict) differences.push('The photo features suggest different item types.')
      const ordinal = row.foundPhoto
      return {
        lost: { name: row.lostName, photo: row.lostPhoto ? `/api/public/reports/${row.lostSlug}/photo` : null },
        found: { name: row.foundName, photo: ordinal !== null && Number.isInteger(ordinal) && ordinal >= 0 && ordinal <= 5
          ? `/api/public/reports/${slug}/photo-${ordinal}` : null },
        evidence, differences,
      }
    },
    moderationStatus(user: string) {
      return value<ModerationStatus>('finn_member', 'select finn.moderation_status() as result', [], user)
    },
    canReviewLocally(user: string) {
      return value<boolean>('finn_local_reviewer', 'select finn.local_review_allowed() as result', [], user)
    },
    localReviewQueue(user: string) {
      return value<ReviewSummary[]>('finn_local_reviewer', 'select finn.local_review_queue() as result', [], user)
    },
    localReviewCase(user: string, kind: ReviewKind, id: string) {
      return value<ReviewCase>('finn_local_reviewer', 'select finn.local_review_case($1,$2) as result', [kind, id], user)
    },
    localReviewMedia(user: string, kind: ReviewKind, id: string) {
      return as('finn_local_reviewer', async (sql) => (await sql.query<Pick<MediaRow, 'storage_key' | 'byte_size' | 'checksum'> & { slot: number }>(
        'select * from finn.local_review_media($1,$2) order by slot', [kind, id])).rows, user)
    },
    decideLocalReview(user: string, kind: ReviewKind, id: string, key: string, version: number, decision: ReviewDecision,
      reason: string, photoCount: number) {
      return value<string>('finn_local_reviewer', 'select finn.decide_local_review($1,$2,$3,$4,$5,$6,$7) as result',
        [kind, id, key, version, decision, reason, photoCount], user)
    },
    appealModeration(user: string, target: string, explanation: string) {
      return value<string>('finn_member', 'select finn.submit_moderation_appeal($1,$2) as result', [target, explanation], user)
    },
    withdrawAppeal(user: string, target: string) {
      return value<string>('finn_member', 'select finn.withdraw_moderation_appeal($1) as result', [target], user)
    },
    withdrawReport(user: string, target: string) {
      return value<string>('finn_member', 'select finn.withdraw_report($1) as result', [target], user)
    },
    concernModeration(user: string, slug: string, reason: ConcernReason, detail: string) {
      return value<string>('finn_member', 'select finn.submit_moderation_concern($1,$2,$3) as result', [slug, reason, detail], user)
    },
    supportStatus(user: string) {
      return value<SupportStatus>('finn_member', 'select finn.support_report_status() as result', [], user)
    },
    confirmSolicitation(user: string, key: string, signature: Uint8Array) {
      return value<string>('finn_service', 'select finn.confirm_report_solicitation($1,$2,$3) as result', [user, key, signature])
    },
    tagPage(user: string, from: number) {
      return value<Omit<TagPage, 'localPreview'>>('finn_member', 'select finn.personal_tag_page($1) as result', [from], user)
    },
    createTag(user: string, key: string, label: string) {
      return value<string>('finn_member', 'select finn.create_personal_tag($1,$2,$3) as result',
        [key, randomBytes(18).toString('base64url'), label], user)
    },
    revokeTag(user: string, id: string) {
      return value<boolean>('finn_member', 'select finn.revoke_personal_tag($1) as result', [id], user)
    },
    tagCode(user: string, id: string) {
      return value<string>('finn_member', 'select finn.personal_tag_code($1) as result', [id], user)
    },
    tagActive(code: string) {
      return value<boolean>('finn_guest', 'select finn.personal_tag_active($1) as result', [code])
    },
    tagReportAccess(user: string, code: string) {
      return value<TaggedReportAccess>('finn_member', 'select finn.tag_report_access($1,false) as result', [code], user)
    },
    saveReport(user: string, key: string, hash: Uint8Array, input: ReportInput, mediaIds: string[],
      review: { fingerprint: Uint8Array | null; hold: ReportHold | 'clear'; checkPhoto: boolean }) {
      return as('finn_member', async (sql): Promise<ReportSaveResult> => {
        const id = randomUUID()
        const slug = randomBytes(18).toString('base64url')
        const { rows: planned } = await sql.query<{ reason: ReportHold | 'clear' | 'restricted' }>(
          'select finn.choose_report_review($1,$2) as reason', [review.fingerprint, review.hold])
        const reason = planned[0].reason
        if (reason === 'restricted') return { kind: 'restricted' }
        if (input.linkedComplaint || input.tagCode) {
          const existing = await savedSubmission(sql, user, key)
          if (existing) return replay(existing, hash)
        }
        if (input.linkedComplaint) {
          const locked = await sql.query<{ id: string | null }>('select finn.lock_found_complaint($1) as id', [input.linkedComplaint])
          if (!locked.rows[0]?.id) return { kind: 'invalid_link' }
        }
        if (input.tagCode) {
          const { rows } = await sql.query<{ access: TaggedReportAccess }>('select finn.tag_report_access($1,true) as access', [input.tagCode])
          if (rows[0].access !== 'eligible') return { kind: 'tag_rejected', result: rows[0].access }
        }
        const claimed = await sql.query(`insert into finn.report_submissions (actor_id, idempotency_key, request_hash, report_id)
          values ($1, $2, $3, $4) on conflict (actor_id, idempotency_key) do nothing returning report_id`, [user, key, hash, id])
        if (!claimed.rows.length) {
          const existing = await savedSubmission(sql, user, key)
          if (!existing) throw new Error('Submission could not be recovered.')
          return replay(existing, hash)
        }
        const fields = publicSubmissionFields(input)
        const saved = await sql.query<ReceiptRow>(`insert into finn.reports
          (id, owner_id, campus_slug, public_slug, kind, name, description, location, custody, publication_state)
          values ($1, $2, 'necn', $3, $4, $5, $6, $7, $8, $9)
          returning kind, publication_state, created_at, public_slug`,
        [id, user, slug, input.kind, fields.name || null, fields.description || null, fields.location || null,
          fields.custody || null, reason === 'clear' ? 'published' : 'held'])
        for (const [ordinal, mediaId] of mediaIds.entries()) {
          const attached = await sql.query(`update finn.staged_media set state = 'attached'
            where id = $1 and owner_id = $2 and state = 'ready' returning id`, [mediaId, user])
          if (!attached.rows.length) throw new Error('Staged media is unavailable.')
          await sql.query('insert into finn.report_media (report_id, ordinal, media_id) values ($1, $2, $3)', [id, ordinal, mediaId])
        }
        if (input.privateDetail) await sql.query(
          'insert into finn.report_secrets (report_id, identifying_detail) values ($1, $2)', [id, input.privateDetail])
        if (input.linkedComplaint || input.challengePrompt) await sql.query(
          'select finn.set_found_context($1,$2,$3)', [id, input.linkedComplaint ?? null, input.challengePrompt ?? null])
        if (input.kind === 'found') await sql.query(`insert into finn.item_events (report_id, event_type, actor_id, location)
          values ($1, 'initial_custody', $2, $3)`, [id, user, input.custody])
        await sql.query('select finn.record_report_review($1,$2,$3,$4)', [id, review.fingerprint, reason, review.checkPhoto])
        if (input.photoConsent) await sql.query('select finn.record_photo_consent($1)', [id])
        if (input.tagCode) await sql.query('select finn.link_tagged_report($1,$2)', [id, input.tagCode])
        return { kind: 'saved', report: receipt({ ...saved.rows[0], linked: input.linkedComplaint }) }
      }, user)
    },
    stageMedia(user: string, id: string, key: string, bytes: Uint8Array) {
      return as('finn_member', (sql) => sql.query(
        `insert into finn.staged_media (id, owner_id, storage_key, byte_size, checksum) values ($1, $2, $3, $4, $5)`,
        [id, user, key, bytes.byteLength, digest(bytes)]), user)
    },
    readyMedia(user: string, id: string) {
      return as('finn_member', async (sql) => {
        const { rows } = await sql.query(`update finn.staged_media set state = 'ready'
          where id = $1 and state = 'pending' returning id`, [id])
        return rows.length === 1
      }, user)
    },
    listMedia(user: string) {
      return as('finn_member', async (sql) => {
        const { rows } = await sql.query<{ id: string; state: MediaRow['state'] }>(
          'select id, state from finn.staged_media order by created_at desc limit 50')
        return rows
      }, user)
    },
    readMedia(user: string, id: string) {
      return as('finn_member', async (sql) => {
        const { rows } = await sql.query<MediaRow>(`select id, storage_key, byte_size, checksum, state
          from finn.staged_media where id = $1 and state = 'ready'`, [id])
        return rows[0] ?? null
      }, user)
    },
    markMediaForDeletion(user: string, id: string) {
      return as('finn_member', async (sql) => {
        const { rows } = await sql.query<{ storage_key: string }>(`update finn.staged_media
          set state = 'delete_pending' where id = $1 and (
            state in ('ready', 'delete_pending') or (state = 'pending' and created_at < now() - interval '2 minutes')
          )
          returning storage_key`, [id])
        return rows[0]?.storage_key ?? null
      }, user)
    },
    markPendingMediaForCleanup(user: string, id: string) {
      return as('finn_member', (sql) => sql.query(
        "update finn.staged_media set state = 'delete_pending' where id = $1 and state = 'pending'", [id]), user)
    },
    removeMedia(user: string, id: string) {
      return as('finn_member', (sql) => sql.query(
        "delete from finn.staged_media where id = $1 and state = 'delete_pending'", [id]), user)
    },
  }
}

export type Store = ReturnType<typeof createStore>
