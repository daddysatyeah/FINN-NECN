import type { IncomingMessage } from 'node:http'
import type { ConcernReason } from '../shared/phase-07.ts'
import { HttpError } from './http.ts'
import { jsonFields, recoveryText, slugPattern } from './recovery-input.ts'

export async function readAppeal(request: IncomingMessage) {
  const { explanation } = await jsonFields(request, 'explanation')
  const text = recoveryText(explanation, 1200, true)
  if (!text) throw new HttpError(400, 'invalid_appeal')
  return text
}

export async function readConcern(request: IncomingMessage): Promise<{ slug: string; reason: ConcernReason; detail: string }> {
  const { slug, reason, detail } = await jsonFields(request, 'detail,reason,slug')
  if (typeof slug !== 'string' || !slugPattern.test(slug) ||
    (reason !== 'spam' && reason !== 'irrelevant' && reason !== 'abusive' && reason !== 'privacy')) {
    throw new HttpError(400, 'invalid_concern')
  }
  return { slug, reason, detail: recoveryText(detail, 500, true) }
}
