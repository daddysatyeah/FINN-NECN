import { randomUUID } from 'node:crypto'
import { scopedTransaction } from './store.ts'
import type { Database } from './store.ts'
import type { PushOutcome, PushSender } from './push-transport.ts'

type Delivery = { event_id: string; device_id: string; endpoint: string; p256dh: string; auth: string; kind: string; slug: string | null }

export async function drainPush(database: Database, send: PushSender) {
  const leaseCall = async <T>(query: string, params?: unknown[]) => scopedTransaction(database, 'finn_push',
    (sql) => sql.query<{ result: T }>(query, params))
  const expanded = (await leaseCall<number>('select finn.expand_push_events() as result')).rows[0].result
  let processed = 0
  const outcomes: Record<PushOutcome, number> = { sent: 0, expired: 0, retry: 0, failed: 0, cancelled: 0 }
  for (; processed < 25; processed += 1) {
    const lease = randomUUID()
    const task = (await scopedTransaction(database, 'finn_push', (sql) =>
      sql.query<Delivery>('select * from finn.lease_push_delivery($1)', [lease]))).rows[0]
    if (!task) break
    const args = [task.event_id, task.device_id, lease]
    const allowed = (await leaseCall<boolean>('select finn.confirm_push_delivery($1,$2,$3) as result', args)).rows[0].result
    let outcome: PushOutcome = 'cancelled'
    if (allowed) {
      const publicLost = task.kind === 'lost' && !!task.slug && /^[A-Za-z0-9_-]{8,80}$/.test(task.slug)
      try {
        outcome = await send({ endpoint: task.endpoint, keys: { p256dh: task.p256dh, auth: task.auth } }, {
          title: publicLost ? 'New lost complaint' : 'FINN update',
          body: publicLost ? 'A lost complaint was published on FINN.' : 'Open FINN to view your update.',
          path: publicLost ? `/reports/${task.slug}` : '/notifications',
          tag: `finn-${task.event_id}`,
        })
      } catch {
        outcome = 'retry'
      }
    }
    await leaseCall('select finn.finish_push_delivery($1,$2,$3,$4) as result', [...args, outcome])
    outcomes[outcome] += 1
  }
  return { expanded, processed, outcomes }
}
