const edge = 112
const maxPoints = 40
const descriptorLength = 64

export type Keypoint = { x: number; y: number; bins: number[] }

export function validStructure(value: unknown): value is Keypoint[] {
  return Array.isArray(value) && value.length <= maxPoints && value.every((point) =>
    point && Number.isInteger(point.x) && point.x >= 0 && point.x < edge &&
    Number.isInteger(point.y) && point.y >= 0 && point.y < edge &&
    Array.isArray(point.bins) && point.bins.length === descriptorLength &&
    point.bins.every((n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 127) &&
    point.bins.some((n: number) => n > 0))
}

export function describeStructure(rgb: Buffer): Keypoint[] {
  const size = edge * 2
  const gray = new Float32Array(edge * edge)
  for (let y = 0; y < edge; y += 1) {
    for (let x = 0; x < edge; x += 1) {
      const i = (2 * y * size + 2 * x) * 3
      const neighbors = [i, i + 3, i + size * 3, i + (size + 1) * 3]
      gray[y * edge + x] = neighbors.reduce((sum, p) => sum +
        .299 * rgb[p] + .587 * rgb[p + 1] + .114 * rgb[p + 2], 0) / 4
    }
  }
  const dx = gray.map((_, i) => (gray[i + 1] ?? 0) - (gray[i - 1] ?? 0))
  const dy = gray.map((_, i) => (gray[i + edge] ?? 0) - (gray[i - edge] ?? 0))
  const corners: { x: number; y: number; strength: number }[] = []
  // Exclude the image perimeter and prefer object details over isolated high-contrast edges.
  for (let y = 14; y < edge - 14; y += 2) {
    for (let x = 14; x < edge - 14; x += 2) {
      let xx = 0, yy = 0, xy = 0
      for (let v = -2; v <= 2; v += 1) {
        for (let u = -2; u <= 2; u += 1) {
          const i = (y + v) * edge + x + u
          xx += dx[i] ** 2
          yy += dy[i] ** 2
          xy += dx[i] * dy[i]
        }
      }
      const strength = Math.min(xx, yy) - Math.abs(xy)
      if (strength > 135) corners.push({ x, y, strength })
    }
  }
  const points: Keypoint[] = []
  for (const { x, y } of corners.sort((a, b) => b.strength - a.strength)) {
    if (points.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 7 ** 2)) continue
    const bins = Array<number>(descriptorLength).fill(0)
    for (let v = -8; v < 8; v += 1) {
      for (let u = -8; u < 8; u += 1) {
        const i = (y + v) * edge + x + u
        const bin = (Math.round(Math.atan2(dy[i], dx[i]) * 4 / Math.PI) + 8) % 8
        const within = ((u + 8) % 8) / 8
        const h = ((v + 8) % 8) / 8
        const weight = Math.hypot(dx[i], dy[i])
        for (let row = 0; row < 2; row += 1) {
          for (let col = 0; col < 2; col += 1) {
            // The first four cells provide spatial detail, and four offset cells soften cell boundaries.
            const cell = (row * 2 + col) * 8 + bin
            const wx = col ? (u + 8) / 16 : 1 - (u + 8) / 16
            const wy = row ? (v + 8) / 16 : 1 - (v + 8) / 16
            if (col === Number(u >= 0) && row === Number(v >= 0)) bins[cell] += weight
            bins[cell + 32] += weight * wx * wy * (1 + Math.min(within, 1 - within, h, 1 - h))
          }
        }
      }
    }
    const length = Math.hypot(...bins)
    if (length > 0) points.push({ x, y, bins: bins.map((n) => Math.round(127 * Math.sqrt(n / length) / 1.5)) })
    if (points.length === maxPoints) break
  }
  return points
}

type Pair = { source: Keypoint; target: Keypoint }

function closest(points: Keypoint[], other: Keypoint[]) {
  return points.map(({ bins }) => {
    let best = Infinity, second = Infinity, winner = -1
    for (const [i, point] of other.entries()) {
      let distance = 0
      for (let n = 0; n < descriptorLength; n += 1) distance += (bins[n] - point.bins[n]) ** 2
      if (distance < best) { second = best; best = distance; winner = i }
      else if (distance < second) second = distance
    }
    return best < 28000 && best < .76 * second ? winner : -1
  })
}

function spread(pairs: Pair[]) {
  const xs = pairs.map(({ source }) => source.x)
  const ys = pairs.map(({ source }) => source.y)
  return Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
}

export function compareStructure(source?: Keypoint[], target?: Keypoint[]) {
  const none = { inliers: 0, coverage: 0, agreement: 0 }
  if (!source || !target || Math.min(source.length, target.length) < 4) return none
  const forward = closest(source, target)
  const backward = closest(target, source)
  const pairs = forward.flatMap((j, i) => j >= 0 && backward[j] === i ? [{ source: source[i], target: target[j] }] : [])
  let best: Pair[] = []
  for (const [i, first] of pairs.entries()) {
    for (const second of pairs.slice(i + 1)) {
      const x = second.source.x - first.source.x
      const y = second.source.y - first.source.y
      const u = second.target.x - first.target.x
      const v = second.target.y - first.target.y
      const squared = x * x + y * y
      if (squared < 12 ** 2) continue
      const a = (x * u + y * v) / squared
      const b = (x * v - y * u) / squared
      if (a < .45 || a > 1.8 || Math.abs(b) > .65) continue
      const inliers = pairs.filter(({ source: p, target: q }) => {
        const px = p.x - first.source.x
        const py = p.y - first.source.y
        return (a * px - b * py + first.target.x - q.x) ** 2 +
          (b * px + a * py + first.target.y - q.y) ** 2 <= 4.5 ** 2
      })
      if (inliers.length > best.length || (inliers.length === best.length && spread(inliers) > spread(best))) best = inliers
    }
  }
  if (best.length < 4) return none
  const coverage = spread(best) / edge
  return { inliers: best.length, coverage, agreement: best.length / Math.min(source.length, target.length) }
}
