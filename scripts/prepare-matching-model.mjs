import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { pipeline } from 'node:stream/promises'
import { modelDirectory, modelFiles, modelName, modelRevision } from '../server/matching/model-assets.ts'

async function verified(file, entry) {
  try {
    if ((await stat(file)).size !== entry.size) return false
    const hash = createHash(entry.type === 'git-blob' ? 'sha1' : 'sha256')
    if (entry.type === 'git-blob') hash.update(`blob ${entry.size}\0`)
    for await (const chunk of createReadStream(file)) hash.update(chunk)
    return hash.digest('hex') === entry.digest
  } catch {
    return false
  }
}

await mkdir(new URL('onnx/', modelDirectory), { recursive: true })
await Promise.all(modelFiles.map(async (entry) => {
  const file = new URL(entry.path, modelDirectory)
  if (await verified(file, entry)) return
  const part = new URL(entry.path + '.' + randomUUID() + '.partial', modelDirectory)
  const source = `https://huggingface.co/${modelName}/resolve/${modelRevision}/${entry.path}?download=true`
  const idle = new AbortController()
  let watchdog = setTimeout(() => idle.abort(), 45_000)
  try {
    const response = await fetch(source, { signal: AbortSignal.any([idle.signal, AbortSignal.timeout(300_000)]) })
    if (!response.ok || !response.body) throw new Error(`Model file request failed with HTTP ${response.status}.`)
    let received = 0
    await pipeline(response.body, async function* bounded(chunks) {
      for await (const chunk of chunks) {
        clearTimeout(watchdog)
        watchdog = setTimeout(() => idle.abort(), 45_000)
        received += chunk.byteLength
        if (received > entry.size) throw new Error('Unexpected model download size.')
        yield chunk
      }
    }, createWriteStream(part))
    if (!await verified(part, entry)) throw new Error('Model digest verification failed.')
    await rename(part, file)
    console.log(`Verified ${entry.path} (${entry.size} bytes)`)
  } finally {
    clearTimeout(watchdog)
    await rm(part, { force: true })
  }
}))
console.log('Pinned SigLIP weights and tokenizer verified. Runtime inference can run offline.')
