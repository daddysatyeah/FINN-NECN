import type { ImageAttributes, ImageHue, MatchMode } from '../../shared/phase-04.ts'
import { compareStructure, validStructure } from './structure.ts'
import type { Keypoint } from './structure.ts'
export const vectorLength = 768

export function cosine(first: number[], second: number[]) {
  let score = 0
  for (let i = 0; i < vectorLength; i += 1) score += first[i] * second[i]
  return score
}

export type Signals = { text?: number[]; image?: number[]; attributes: ImageAttributes; textHue?: ImageHue; structure?: Keypoint[] }
export type Score = { mode: MatchMode; score: number; evidence: string[] }
export type Gate = { minimum: number; gap: number }
export type MatchPolicy = Record<MatchMode, Gate>

const hues = new Set<ImageHue>(['red', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink'])
const pattern = /\b(red|orange|yellow|green|blue|purple|pink)\b/gi
export function modeOf(signals: Signals): MatchMode | null {
  if (signals.image) return signals.text ? 'combined' : 'image-to-image'
  return signals.text ? 'text-to-image' : null
}

export function describedHue(value: string): ImageHue | undefined {
  const mentions = [...new Set(value.toLowerCase().match(pattern) ?? [])]
  return mentions.length === 1 && hues.has(mentions[0] as ImageHue) ? mentions[0] as ImageHue : undefined
}

export function validSignals(value: unknown): value is Signals {
  if (!value || typeof value !== 'object') return false
  const item = value as Signals
  const vector = (x: unknown) => {
    if (x === undefined) return true
    if (!Array.isArray(x) || x.length !== vectorLength) return false
    let squaredNorm = 0
    // Indexed reads also reject sparse arrays, which every/reduce silently skip.
    for (let i = 0; i < vectorLength; i++) {
      const n: unknown = x[i]
      if (typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 1) return false
      squaredNorm += n * n
    }
    return Math.abs(squaredNorm - 1) <= .002
  }
  return vector(item.text) && vector(item.image) && !!(item.text || item.image) &&
    !!item.attributes && typeof item.attributes === 'object' && !Array.isArray(item.attributes) &&
    (item.structure === undefined || (!!item.image && validStructure(item.structure))) &&
    (item.attributes.hue === undefined || hues.has(item.attributes.hue)) &&
    (item.textHue === undefined || hues.has(item.textHue)) &&
    (item.attributes.itemType === undefined ||
      (typeof item.attributes.itemType === 'string' && /^[a-z ]{1,32}$/.test(item.attributes.itemType)))
}

export function measure(lost: Signals, found: Signals, combinedTextWeight = .3) {
  const mode = modeOf(lost)
  if (!found.image || !mode) return null
  const ownHue = lost.attributes.hue ?? lost.textHue
  const otherHue = found.attributes.hue

  const textual = lost.text ? cosine(lost.text, found.image) : undefined
  const visual = lost.image ? cosine(lost.image, found.image) : undefined
  const evidence: string[] = []
  if (textual !== undefined) evidence.push('The lost description is visually similar to the found photo.')
  if (visual !== undefined) evidence.push('The two photos have similar visual features.')
  if (ownHue && ownHue === otherHue) evidence.push(lost.attributes.hue
    ? `A prominent ${ownHue} hue is visible in both photos.`
    : `The found photo shows a prominent ${ownHue} hue mentioned in the lost description.`)
  if (lost.attributes.itemType && lost.attributes.itemType === found.attributes.itemType) {
    evidence.push(`Both photos suggest the item type: ${lost.attributes.itemType}.`)
  }
  return {
    mode, score: mode === 'combined' ? (1 - combinedTextWeight) * visual! + combinedTextWeight * textual! : (textual ?? visual!),
    textual, visual, evidence, hueConflict: !!(ownHue && otherHue && ownHue !== otherHue),
    reportedHueConflict: !!(lost.textHue && (
      (lost.attributes.hue && lost.textHue !== lost.attributes.hue) || (otherHue && lost.textHue !== otherHue))),
    itemTypeConflict: !!(lost.attributes.itemType && found.attributes.itemType &&
      lost.attributes.itemType !== found.attributes.itemType),
  }
}

// Included to reproduce the first evaluation and compare both policies on the same images.
export function compare(lost: Signals, found: Signals): Score | null {
  const result = measure(lost, found)
  return result && !result.hueConflict ? result : null
}

export function shortlist<T extends { score: number; mode: MatchMode }>(matches: T[], policy: MatchPolicy) {
  const ordered = [...matches].sort((a, b) => b.score - a.score)
  const first = ordered[0]
  if (!first) return []
  const gate = policy[first.mode]
  if (first.score < gate.minimum || (ordered[1] && first.score - ordered[1].score < gate.gap)) return []
  return ordered.filter((result) => result.score >= policy[result.mode].minimum).slice(0, 3)
}

type Structure = ReturnType<typeof compareStructure>
export type EvidenceScore = NonNullable<ReturnType<typeof measure>> & { retrieval: number; structure: Structure }
type EvidenceGate = Gate & { visual?: number; textual?: number; inliers?: number; coverage?: number }
export type AcceptancePolicy = Record<MatchMode, EvidenceGate>

export function retrieve<T>(lost: Signals, candidates: { item: T; signals: Signals }[], combinedTextWeight = .3) {
  const ranked = candidates.flatMap(({ item, signals }) => {
    const result = measure(lost, signals, combinedTextWeight)
    return result ? [{ item, result, features: signals.structure }] : []
  }).sort((a, b) => b.result.score - a.result.score)

  return ranked.map(({ item, result, features }, index) => {
    // Verify structure for the strongest semantic candidates. Retain all runners-up
    // in the separation check, including colors the center-pixel heuristic disagrees with.
    const structure = compareStructure(index < 6 ? lost.structure : undefined, features)
    const retrieval = result.score + Math.min(.13, .009 * structure.inliers + .12 * structure.coverage)
    return { ...result, item, structure, retrieval }
  }).sort((a, b) => b.retrieval - a.retrieval)
}

export function decide<T extends EvidenceScore>(ranked: T[], policy: AcceptancePolicy) {
  const [first, second] = ranked
  if (!first) return { accepted: null, reason: 'no_candidates' }
  const gate = policy[first.mode]
  if (first.score < gate.minimum) return { accepted: null, reason: 'low_similarity' }
  // A single candidate still has to meet the absolute and corroboration gates.
  if (second && first.retrieval - second.retrieval <= gate.gap) return { accepted: null, reason: 'ambiguous' }
  if ((gate.visual !== undefined && (first.visual ?? -1) < gate.visual) ||
    (gate.textual !== undefined && (first.textual ?? -1) < gate.textual)) return { accepted: null, reason: 'modal_disagreement' }
  if (gate.inliers && (first.structure.inliers < gate.inliers ||
    first.structure.coverage < (gate.coverage ?? 0))) return { accepted: null, reason: 'insufficient_photo_detail' }

  const evidence = [...first.evidence]
  if (gate.inliers) evidence.push('Several photo details line up in both views.')
  return { accepted: { ...first, evidence }, reason: 'accepted' }
}

const stopWords = new Set(['a', 'an', 'and', 'the', 'in', 'by', 'on', 'at', 'with', 'for', 'it', 'my', 'item', 'lost', 'found'])
function words(value: string) {
  return new Set((value.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []).filter((word) => !stopWords.has(word)))
}

export function textMatches<T extends { name: string | null; description: string | null }>(text: string, candidates: T[]) {
  const source = words(text)
  if (!source.size) return []
  return candidates.map((item) => {
    const target = words(`${item.name ?? ''} ${item.description ?? ''}`)
    const common = [...source].filter((word) => target.has(word)).length
    return { item, score: common / new Set([...source, ...target]).size, common }
  }).filter(({ common, score }) => common >= 1 && score >= .4).sort((a, b) => b.score - a.score).slice(0, 3).map(({ item }) => item)
}
