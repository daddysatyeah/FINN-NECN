import { randomUUID, timingSafeEqual } from 'node:crypto'
import { digest, scopedTransaction } from './store.ts'
import type { Database } from './store.ts'
import type { ImageCue } from './moderation-advisor.ts'

type Job = { case_id: string; storage_key: string | null; byte_size: number | null; checksum: Uint8Array | null }
type ModerationDependencies = {
  open: () => Promise<{ advise(bytes: Uint8Array): Promise<ImageCue> }>
  download: (key: string, size: number) => Promise<Uint8Array>
}

export async function runModerationImage(database: Database, dependencies: ModerationDependencies) {
  const lease = randomUUID()
  const { rows } = await scopedTransaction(database, 'finn_moderation_worker', (sql) =>
    sql.query<Job>('select * from finn.lease_moderation_image($1)', [lease]))
  const job = rows[0]
  if (!job) return null
  let cue: ImageCue | 'unavailable' = 'no_cue'
  try {
    const advisor = await dependencies.open()
    for (const photo of rows) {
      if (!photo.storage_key || !photo.byte_size || photo.checksum?.byteLength !== 32) throw new Error('Image unavailable.')
      const input = await dependencies.download(photo.storage_key, photo.byte_size)
      if (input.byteLength !== photo.byte_size || !timingSafeEqual(digest(input), photo.checksum)) {
        throw new Error('Image unavailable.')
      }
      const suggestion = await advisor.advise(input)
      if (suggestion === 'possible_screenshot') {
        cue = suggestion
        break
      }
      if (suggestion !== 'no_cue') throw new Error('Image advice unavailable.')
    }
  } catch {
    // The report stays held even if weights, storage or inference are unavailable.
    cue = 'unavailable'
  }
  await scopedTransaction(database, 'finn_moderation_worker', (sql) =>
    sql.query('select finn.finish_moderation_image($1,$2,$3)', [job.case_id, lease, cue]))
  return cue
}
