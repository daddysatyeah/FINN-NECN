import type { ReportInput, ReportKind } from '../../shared/phase-03'

export type ReportDraft = ReportInput & { key: string; step: 1 | 2; photos: File[]; attempted: boolean }
type ReportContext = Pick<ReportInput, 'linkedComplaint' | 'tagCode'>

const memory = new Map<string, ReportDraft>()
const transferKey = 'finn:guest-draft-transfer'
let opened: Promise<IDBDatabase> | undefined

export function emptyDraft(kind: ReportKind, { linkedComplaint, tagCode }: ReportContext = {}): ReportDraft {
  return { kind, key: crypto.randomUUID(), step: 1, name: '', description: '', location: '', custody: '',
    privateDetail: '', photos: [], attempted: false, linkedComplaint, tagCode }
}
export const draftId = (kind: ReportKind, { linkedComplaint, tagCode }: ReportContext) =>
  tagCode ? `${kind}:tag:${tagCode}` : linkedComplaint ? `${kind}:${linkedComplaint}` : kind

function openDrafts() {
  if (!opened) {
    opened = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('finn-report-drafts', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('drafts')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  return opened
}

async function readDraft(key: string) {
  if (memory.has(key)) return memory.get(key)
  try {
    const db = await openDrafts()
    const draft = await new Promise<ReportDraft | undefined>((resolve, reject) => {
      const request = db.transaction('drafts').objectStore('drafts').get(key)
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    if (draft) memory.set(key, draft)
    return draft
  } catch {
    return undefined
  }
}

export async function writeDraft(key: string, draft: ReportDraft) {
  memory.set(key, draft)
  try {
    const db = await openDrafts()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite')
      transaction.objectStore('drafts').put(draft, key)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
    })
  } catch {
    // The current page retains its input when browser storage is unavailable.
  }
}

export async function discardDraft(key: string) {
  try {
    const db = await openDrafts()
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite')
      transaction.objectStore('drafts').delete(key)
      transaction.oncomplete = () => resolve()
      transaction.onabort = () => reject(transaction.error)
    })
    memory.delete(key)
    return true
  } catch {
    return false
  }
}

async function transferGuestDraft(from: string, to: string, expected: string) {
  try {
    const db = await openDrafts()
    const guest = await new Promise<ReportDraft | undefined>((resolve, reject) => {
      const transaction = db.transaction('drafts', 'readwrite')
      const store = transaction.objectStore('drafts')
      const source = store.get(from)
      const destination = store.get(to)
      let transferred: ReportDraft | undefined
      destination.onsuccess = () => {
        if (source.result?.key === expected && !destination.result) {
          transferred = source.result as ReportDraft
          store.put(transferred, to)
          store.delete(from)
        }
      }
      transaction.oncomplete = () => resolve(transferred)
      transaction.onabort = () => reject(transaction.error)
    })
    if (guest) {
      memory.set(to, guest)
      memory.delete(from)
    }
    return guest
  } catch {
    // An unsuccessful transfer leaves the guest draft in its old scope.
    return undefined
  }
}

export async function loadDraft(scope: string, kind: ReportKind, context: ReportContext) {
  const id = draftId(kind, context)
  const key = `${scope}:${id}`
  const transfer = scope === 'guest' ? null : takeDraftTransfer(id)
  const saved = await readDraft(key)
  if (saved) return saved
  if (transfer) {
    const guest = await transferGuestDraft(`guest:${id}`, key, transfer)
    if (guest) return guest
  }
  return emptyDraft(kind, context)
}

export function allowDraftTransfer(draft: ReportDraft) {
  try {
    sessionStorage.setItem(transferKey + ':' + draftId(draft.kind, draft), JSON.stringify({ key: draft.key, at: Date.now() }))
  } catch {
    // Keep the draft in guest scope if a same-tab handoff cannot be recorded.
  }
}

function takeDraftTransfer(id: string): string | null {
  try {
    const key = transferKey + ':' + id
    const raw = sessionStorage.getItem(key)
    if (!raw) return null
    sessionStorage.removeItem(key)
    const record = JSON.parse(raw)
    if (typeof record.key === 'string' && typeof record.at === 'number' && Date.now() - record.at < 15 * 60_000) return record.key
  } catch {
    // Guest content remains scoped to the guest draft.
  }
  return null
}
