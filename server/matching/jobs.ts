import { randomUUID, timingSafeEqual } from 'node:crypto'
import type { PrivateMedia } from '../providers.ts'
import { digest, scopedTransaction } from '../store.ts'
import type { Database, Sql } from '../store.ts'
import { featureVersion, modelId } from './model-assets.ts'
import { describedHue, modeOf, validSignals } from './rank.ts'
import type { Signals } from './rank.ts'
import type { LocalModel } from './model.ts'
import { manualTextCandidates, rankByModality } from './modality.ts'
import { automaticPhotoMatching, modalityPolicy } from './policy.ts'
import { assessFinal, finalPolicy, finalPolicyVersion } from './final-policy.ts'

type Assignment = { report_id: string; revision: number; lease_id: string; attempts: number }
type Input = {
  id: string; revision: number; kind: 'lost' | 'found'; name: string | null; description: string | null
  storage_key: string | null; byte_size: number | null; checksum: Uint8Array | null
}
type Failure = 'model_unavailable' | 'media_unavailable' | 'invalid_model_output' | 'no_input'
type Feature = { report_id: string; revision: number; signals: unknown }
type Model = Pick<LocalModel, 'id' | 'text' | 'image'>

export type MatchingDependencies = {
  model: () => Promise<Model>
  media: Pick<PrivateMedia, 'download'>
  allowNoticeIntents?: boolean
}

async function acquire(db: Database) {
  return scopedTransaction(db, 'finn_matcher', async (sql) => {
    await sql.query(`update finn.match_jobs set state = 'unavailable', last_error = 'lease_expired', lease_id = null,
      lease_until = null where state = 'working' and attempts >= 3 and lease_until <= now()`)
    const { rows } = await sql.query<Assignment>(`with candidate as (
      select report_id from finn.match_jobs where attempts < 3 and (
        (state = 'pending' and available_at <= now()) or (state = 'working' and lease_until <= now())
      ) order by available_at, report_id limit 1 for update skip locked
    )
    update finn.match_jobs j set state = 'working', attempts = j.attempts + 1, lease_id = $1, lease_until = now() + interval '2 minutes'
    from candidate where j.report_id = candidate.report_id
    returning j.report_id, j.revision, j.lease_id, j.attempts`, [randomUUID()])
    return rows[0] ?? null
  })
}

async function fail(db: Database, job: Assignment, reason: Failure, transient: boolean) {
  const retry = transient && job.attempts < 3
  await scopedTransaction(db, 'finn_matcher', (sql) => sql.query(`update finn.match_jobs
    set state = $4, last_error = $5, available_at = now() + ($6::int * interval '1 second'),
      lease_id = null, lease_until = null
    where report_id = $1 and revision = $2 and lease_id = $3 and state = 'working'`,
  [job.report_id, job.revision, job.lease_id, retry ? 'pending' : 'unavailable', reason, retry ? 30 * job.attempts : 0]))
}

async function inputFor(sql: Sql, id: string) {
  const { rows } = await sql.query<Input>('select * from finn.matching_input($1)', [id])
  return rows[0] ?? null
}

async function commit(db: Database, job: Assignment, input: Input, signals: Signals, settings: MatchingDependencies) {
  return scopedTransaction(db, 'finn_matcher', async (sql) => {
    await sql.query('select pg_advisory_xact_lock(47290104)')
    const confirmed = await sql.query(`select report_id from finn.match_jobs
      where report_id=$1 and revision=$2 and lease_id=$3 and lease_until > now() and state='working' for update`,
    [job.report_id, job.revision, job.lease_id])
    if (!confirmed.rows.length || !await inputFor(sql, job.report_id)) return

    await sql.query(`insert into finn.match_features (report_id, revision, model_id, signals) values ($1,$2,$3,$4)
      on conflict (report_id) do update set revision=excluded.revision, model_id=excluded.model_id, signals=excluded.signals`,
    [job.report_id, job.revision, featureVersion, JSON.stringify(signals)])
    await sql.query(`update finn.match_jobs set state='ready', lease_id=null, lease_until=null, last_error=null where report_id=$1`,
      [job.report_id])

    if (input.kind === 'found') {
      await sql.query('select finn.enqueue_lost_for_found($1)', [job.report_id])
      return
    }
    const { rows: peers } = await sql.query<Feature>('select * from finn.matching_candidates($1,$2)', [job.report_id, featureVersion])
    const candidates = peers.flatMap((peer) => {
      if (!validSignals(peer.signals)) return []
      return [{ item: { id: peer.report_id, revision: peer.revision }, signals: peer.signals }]
    })
    const mode = modeOf(signals)
    const ranked = rankByModality(signals, candidates)
    const review = mode === 'text-to-image'
    const { accepted } = review ? { accepted: null } : assessFinal(ranked, finalPolicy)
    const suggestions = review ? manualTextCandidates(ranked, modalityPolicy) : accepted ? [accepted] : []
    await sql.query('delete from finn.possible_matches where lost_id=$1', [job.report_id])
    for (const suggestion of suggestions) {
      await sql.query(`insert into finn.possible_matches
        (lost_id, found_id, lost_revision, found_revision, model_id, mode, rank_score, evidence, decision, policy_id)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`, [job.report_id, suggestion.item.id, job.revision, suggestion.item.revision,
        featureVersion, suggestion.mode, Math.max(-1, Math.min(1, suggestion.retrieval)), JSON.stringify(suggestion.evidence),
        review ? 'manual_review' : 'photo_candidate', finalPolicyVersion])
    }
    if (accepted && (settings.allowNoticeIntents ?? automaticPhotoMatching(accepted.mode))) {
      await sql.query(`insert into finn.match_notice_intents (lost_id,found_id) values ($1,$2) on conflict do nothing`,
        [job.report_id, accepted.item.id])
    }
  })
}

export async function workNextMatch(db: Database, settings: MatchingDependencies) {
  const job = await acquire(db)
  if (!job) return false
  const { input, cached } = await scopedTransaction(db, 'finn_matcher', async (sql) => {
    const input = await inputFor(sql, job.report_id)
    const { rows } = await sql.query<{ signals: unknown }>(
      'select signals from finn.match_features where report_id=$1 and revision=$2 and model_id=$3',
      [job.report_id, job.revision, featureVersion])
    return { input, cached: rows[0]?.signals }
  })
  if (!input || input.revision !== job.revision) {
    await fail(db, job, 'no_input', false)
    return true
  }
  if (validSignals(cached)) {
    await commit(db, job, input, cached, settings)
    return true
  }
  const description = `${input.name ?? ''} ${input.description ?? ''}`.trim().slice(0, 700)
  if ((!description && !input.storage_key) || (input.kind === 'found' && !input.storage_key)) {
    await fail(db, job, 'no_input', false)
    return true
  }
  let model: Model
  try {
    model = await settings.model()
  } catch {
    await fail(db, job, 'model_unavailable', false)
    return true
  }
  let bytes: Uint8Array | undefined
  if (input.storage_key && input.byte_size && input.checksum) {
    try {
      bytes = await settings.media.download(input.storage_key, input.byte_size)
      if (bytes.byteLength !== input.byte_size || !timingSafeEqual(digest(bytes), input.checksum)) throw new Error()
    } catch {
      await fail(db, job, 'media_unavailable', true)
      return true
    }
  }
  let signals: Signals
  try {
    if (model.id !== modelId) throw new Error('Unexpected model revision.')
    const visual = bytes ? await model.image(bytes) : null
    signals = {
      text: input.kind === 'lost' && description ? await model.text(`a photo of ${description}`) : undefined,
      image: visual?.vector, structure: visual?.structure, attributes: visual?.attributes ?? {}, textHue: describedHue(description),
    }
    if (!validSignals(signals)) throw new Error('Unexpected model output.')
  } catch {
    await fail(db, job, 'invalid_model_output', true)
    return true
  }
  await commit(db, job, input, signals, settings)
  return true
}

export async function retryUnavailableMatches(db: Database) {
  await scopedTransaction(db, 'finn_matcher', (sql) => sql.query(`update finn.match_jobs
    set state='pending', attempts=0, available_at=now(), last_error=null
    where state='unavailable' and last_error <> 'no_input'`))
}
