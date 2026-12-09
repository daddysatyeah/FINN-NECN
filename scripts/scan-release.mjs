import { spawnSync } from 'node:child_process'
import { readFile } from 'node:fs/promises'

function git(args, input) {
  const result = spawnSync('git', args, { input, maxBuffer: 128 * 1024 * 1024 })
  if (result.status !== 0) throw new Error('Release scan could not read Git objects.')
  return result.stdout
}
const findings = new Set()
const forbidden = /(?:^|\/)(?:\.env(?!\.example$)(?:\..*)?|[^/]*service[-_]account[^/]*\.json|[^/]*\.(?:key|p12|pfx|dpapi|dump)|avatar-art|showcase-assets|test-results|node_modules)(?:\/|$)/i
function inspect(path, bytes) {
  if (forbidden.test(path)) findings.add(`${path}: restricted path`)
  if (bytes.includes(0)) return
  const text = bytes.toString('utf8')
  if (/-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----\s+[A-Za-z0-9+/=]{30}/.test(text) ||
    /\bgh[pousr]_[A-Za-z0-9]{30,}\b/.test(text) || /\bgithub_pat_[A-Za-z0-9_]{50,}\b/.test(text) ||
    /\bsb_secret_[A-Za-z0-9_-]{20,}\b/.test(text) || /\bAKIA[0-9A-Z]{16}\b/.test(text)) {
    findings.add(`${path}: credential signature`)
  }
  for (const token of text.matchAll(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{20,}\b/g)) {
    try {
      const payload = JSON.parse(Buffer.from(token[0].split('.')[1], 'base64url').toString())
      if (payload.role === 'service_role') findings.add(`${path}: privileged token`)
    } catch { /* Invalid sample/token structure is not a credential finding. */ }
  }
}

const staged = process.argv.includes('--staged')
const paths = git(staged ? ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'] : ['ls-files', '-z'])
  .toString().split('\0').filter(Boolean)
for (const path of paths) inspect(path, staged ? git(['show', ':' + path]) : await readFile(path))
let history = 0
if (process.argv.includes('--history')) {
  const objects = git(['rev-list', '--objects', 'HEAD']).toString().trim().split('\n')
    .map(line => { const index = line.indexOf(' '); return [index < 0 ? line : line.slice(0, index), index < 0 ? '' : line.slice(index + 1)] })
  const output = git(['cat-file', '--batch'], objects.map(([sha]) => sha).join('\n') + '\n')
  let offset = 0
  for (const [, path] of objects) {
    const end = output.indexOf(10, offset)
    const [, type, length] = output.subarray(offset, end).toString().split(' ')
    const size = Number(length)
    if (!Number.isInteger(size) || size < 0) throw new Error('Invalid Git scan response.')
    offset = end + 1
    if (type === 'blob') { inspect(path, output.subarray(offset, offset + size)); history++ }
    offset += size + 1
  }
}
if (findings.size) {
  // Report paths/reasons only, never matching credential values or raw lines.
  for (const finding of findings) console.error(finding)
  process.exitCode = 1
} else console.log(`Release pattern scan PASS: ${paths.length} files and ${history} historical blobs. This is not proof that all PII or secrets are absent; review the explicit allowlist too.`)
