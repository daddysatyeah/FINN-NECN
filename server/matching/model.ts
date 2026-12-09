import './runtime-privacy.ts'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat, readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { Tokenizer } from '@huggingface/tokenizers'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import sharp from 'sharp'
import type { ImageAttributes, ImageHue } from '../../shared/phase-04.ts'
import { modelDirectory, modelFiles, modelId } from './model-assets.ts'
import { cosine, vectorLength } from './rank.ts'
import { describeStructure } from './structure.ts'
import type { Keypoint } from './structure.ts'

type Vector = number[]
const pixels = 224
const objects = ['backpack', 'water bottle', 'calculator', 'headphones', 'wallet', 'umbrella', 'notebook', 'pencil case',
  'computer mouse', 'mug', 'keys', 'shoe', 'hat', 'chair', 'a different object']

function embedding(session: InferenceSession, result: InferenceSession.ReturnType) {
  const tensor = result[session.outputNames.find((name) =>
    ['pooler_output', 'text_embeds', 'image_embeds'].includes(name)) ?? '']
  if (!tensor || tensor.dims.length !== 2 || tensor.dims[0] !== 1 || tensor.dims[1] !== vectorLength ||
    !(tensor.data instanceof Float32Array)) throw new Error('Unexpected embedding output.')
  const raw = Array.from(tensor.data)
  const length = Math.sqrt(raw.reduce((sum, value) => sum + value * value, 0))
  if (!Number.isFinite(length) || length < .00001) throw new Error('Invalid embedding.')
  return raw.map((value) => value / length)
}

function prominentHue(data: Buffer): ImageHue | undefined {
  const counts = new Map<ImageHue, number>()
  for (let y = 56; y < 168; y += 2) {
    for (let x = 56; x < 168; x += 2) {
      const i = (y * pixels + x) * 3
      const r = data[i] / 255
      const g = data[i + 1] / 255
      const b = data[i + 2] / 255
      const max = Math.max(r, g, b)
      const delta = max - Math.min(r, g, b)
      if (max < .19 || delta / max < .36) continue
      const raw = (max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60
      const hue = (raw + 360) % 360
      const label = hue < 18 || hue > 345 ? 'red' : hue < 43 ? 'orange' : hue < 70 ? 'yellow'
        : hue < 163 ? 'green' : hue < 253 ? 'blue' : hue < 299 ? 'purple' : 'pink'
      counts.set(label, (counts.get(label) ?? 0) + 1)
    }
  }
  const [first, second] = [...counts.entries()].sort((a, b) => b[1] - a[1])
  if (!first || first[1] < 560 || first[1] < 2 * (second?.[1] ?? 0)) return undefined
  return first[0]
}

export async function verifyModelFiles(directory = modelDirectory) {
  for (const file of modelFiles) {
    const url = new URL(file.path, directory)
    try {
      if ((await stat(url)).size !== file.size) return false
      const hash = createHash(file.type === 'git-blob' ? 'sha1' : 'sha256')
      if (file.type === 'git-blob') hash.update(`blob ${file.size}\0`)
      for await (const bytes of createReadStream(url)) hash.update(bytes)
      if (hash.digest('hex') !== file.digest) return false
    } catch {
      return false
    }
  }
  return true
}

export async function openModel(directory = modelDirectory) {
  if (!await verifyModelFiles(directory)) throw new Error('Pinned model files unavailable.')
  const [tokenizer, config] = await Promise.all(['tokenizer.json', 'tokenizer_config.json'].map(async (path) =>
    JSON.parse(await readFile(new URL(path, directory), 'utf8'))))
  const encoder = new Tokenizer(tokenizer, config)
  const options: InferenceSession.SessionOptions = {
    executionProviders: ['cpu'], intraOpNumThreads: 2, interOpNumThreads: 1,
    enableCpuMemArena: false,
    // Avoid a second packed copy of constant weights in each resident encoder.
    extra: { session: { disable_prepacking: '1' } },
  }
  const textSession = await InferenceSession.create(fileURLToPath(new URL('onnx/text_model_quantized.onnx', directory)), options)
  let imageSession: InferenceSession
  try {
    imageSession = await InferenceSession.create(fileURLToPath(new URL('onnx/vision_model_quantized.onnx', directory)), options)
  } catch (error) {
    await textSession.release()
    throw error
  }

  async function text(value: string) {
    const { ids } = encoder.encode(value.normalize('NFKC').toLowerCase())
    const tokens = new BigInt64Array(64).fill(1n)
    tokens.set(ids.slice(0, 63).map(BigInt))
    const output = await textSession.run({ input_ids: new Tensor('int64', tokens, [1, 64]) })
    return embedding(textSession, output)
  }

  let prototypes: Promise<Vector[]> | undefined
  async function image(input: Uint8Array): Promise<{ vector: Vector; attributes: ImageAttributes; structure: Keypoint[] }> {
    const raw = await sharp(input, { limitInputPixels: 16_777_216, failOn: 'warning' })
      .rotate().flatten({ background: '#ededed' }).resize(pixels, pixels, { fit: 'fill', kernel: 'cubic' })
      .toColourspace('srgb').removeAlpha().raw().toBuffer()
    if (raw.length !== 3 * pixels * pixels) throw new Error('Unexpected image channels.')
    const values = new Float32Array(raw.length)
    const plane = pixels * pixels
    for (let i = 0; i < plane; i += 1) {
      for (let channel = 0; channel < 3; channel += 1) values[channel * plane + i] = raw[3 * i + channel] / 127.5 - 1
    }
    const out = await imageSession.run({ pixel_values: new Tensor('float32', values, [1, 3, pixels, pixels]) })
    const vector = embedding(imageSession, out)
    prototypes ??= (async () => {
      const embeddings = []
      for (const object of objects) embeddings.push(await text(`a photo of a ${object}`))
      return embeddings
    })()
    const classes = (await prototypes).map((item, index) => ({ name: objects[index], score: cosine(vector, item) }))
      .sort((a, b) => b.score - a.score)
    const [best, runnerUp] = classes
    const itemType = best.name !== 'a different object' && best.score >= .12 && best.score - runnerUp.score >= .025
      ? best.name : undefined
    return { vector, attributes: { hue: prominentHue(raw), itemType }, structure: describeStructure(raw) }
  }
  return { id: modelId, text, image, async close() { await Promise.all([textSession.release(), imageSession.release()]) } }
}

export type LocalModel = Awaited<ReturnType<typeof openModel>>
