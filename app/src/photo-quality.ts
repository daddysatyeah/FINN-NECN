const side = 64
type Quality = { pixels: Uint8Array; dark: boolean; soft: boolean }

export function measurePhoto(data: Uint8ClampedArray): Quality {
  const pixels = new Uint8Array(side * side)
  let light = 0, shadows = 0, edges = 0
  for (let index = 0; index < pixels.length; index++) {
    const offset = index * 4
    const grey = (54 * data[offset] + 183 * data[offset + 1] + 19 * data[offset + 2]) >> 8
    pixels[index] = grey
    light += grey
    if (grey < 45) shadows++
  }
  for (let row = 1; row < side - 1; row++) {
    for (let column = 1; column < side - 1; column++) {
      const i = row * side + column
      edges += (4 * pixels[i] - pixels[i - 1] - pixels[i + 1] - pixels[i - side] - pixels[i + side]) ** 2
    }
  }
  return { pixels, dark: light / pixels.length < 62 || shadows / pixels.length > .78, soft: edges / ((side - 2) ** 2) < 72 }
}

export function samePhotoView(first: Quality, second: Quality) {
  if (first.soft || second.soft) return false
  const difference = first.pixels.reduce((sum, value, index) => sum + Math.abs(value - second.pixels[index]), 0)
  return difference / (side * side) <= 3
}

export async function checkPhotos(files: File[], stop: AbortSignal) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = side
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error()
  const checked: { digest: string | null; quality?: Quality }[] = []
  const tips: string[][] = []
  for (const [index, file] of files.entries()) {
    if (stop.aborted) break
    const digest = crypto.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())).join(',') : null
    const duplicate = checked.findIndex((prior) => digest !== null && prior.digest === digest)
    if (duplicate >= 0) {
      checked.push({ digest })
      tips.push([`Same file as photo ${duplicate + 1}. Try a different angle.`])
      continue
    }
    const bitmap = await createImageBitmap(file, { resizeWidth: side, resizeHeight: side, resizeQuality: 'medium' })
    try {
      if (stop.aborted) break
      context.clearRect(0, 0, side, side)
      context.drawImage(bitmap, 0, 0, side, side)
      const quality = measurePhoto(context.getImageData(0, 0, side, side).data)
      const similar = checked.findIndex((prior) => prior.quality && samePhotoView(quality, prior.quality))
      checked.push({ digest, quality })
      tips[index] = [
        ...(quality.dark ? ['This photo looks dark. Try brighter, even light.'] : []),
        ...(quality.soft ? ['Details look soft. Hold steady and focus on the item.'] : []),
        ...(similar >= 0 ? [`Very similar to photo ${similar + 1}. Try another side or a closer detail.`] : []),
      ]
    } finally { bitmap.close() }
  }
  return tips
}
