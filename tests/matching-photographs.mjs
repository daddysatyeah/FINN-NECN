import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import sharp from 'sharp'

// ALOI physical object numbers. Description labels were transcribed from the catalog
// before running inference. Array order assigns modes and perturbations consistently.
const calibrationGallery = [
  [1, 'brown plush dog wearing a red and white hat'], [6, 'small terracotta flower pot'],
  [8, 'lime green square plastic container'], [11, 'gray bottle with a black ridged cap'],
  [14, 'upright yellow squeeze tube with red print'], [16, 'solid red rectangular block'],
  [17, 'glossy dark red onion'], [18, 'orange Pickwick tea carton'], [21, 'black rectangular box with a red switch'],
  [25, 'multicolor patchwork ball'], [28, 'black compact camera with round lens'], [30, 'shallow speckled blue bowl'],
  [33, 'wooden horse knight chess piece'], [34, 'small tea light with white wick in a metal cup'],
  [38, 'brown shaggy toy with orange hood'], [39, 'dark glass bottle with a red cap and diamond label'],
  [40, 'frosted round light bulb with metal screw base'], [41, 'round textured green glass bowl'],
  [43, 'little rectangular silver picture frame'], [44, 'small cream and brown plush dog'],
]
const calibrationAbsent = [
  [2, 'black and gold folded material'], [4, 'round pale ball with crossed strands'], [7, 'ivory spiral shell'],
  [9, 'red blue and white sneakers'], [10, 'small figure on a tan pedestal'], [12, 'blue cylinder with white base'],
  [13, 'small yellow square carton'], [19, 'solid green rectangular block'], [20, 'ornate brass handbell'],
  [22, 'small dark pointed cone'], [23, 'blue toy mouse with red ears'], [26, 'rectangular blue and red carton'],
  [27, 'dark gray rough stone'], [29, 'long cream rectangular carton'], [31, 'yellow group of plush animals'],
  [35, 'off-white fluted ramekin'], [37, 'dark blue bottle with white cap lying sideways'],
  [42, 'small group of metal keys'], [45, 'short orange candle with a curved wick'], [46, 'dark blue Pickwick tea carton'],
]
const independentGallery = [
  [3, 'small rusty red irregular pebble'], [5, 'tan walnut in its shell'], [15, 'yellow round toy with a smiling face'],
  [24, 'yellow square plastic container with wide lip'], [32, 'brown stuffed animal with drooped ears'],
  [36, 'white mug with pink flowers and a side handle'], [47, 'tall brown fluted cup with white rim'],
  [48, 'round woven basket with fitted lid'], [49, 'shiny pink gift bow'],
  [51, 'brown perforated cork shaped like a mushroom'], [52, 'small brown spiked round seed head'],
  [54, 'small red and black wheeled vehicle'], [55, 'red and yellow ball ends joined by a blue handle'],
  [56, 'clear block holding two vertical metal posts'], [57, 'large brown pinecone'],
  [58, 'little rectangular blue toy trailer'], [59, 'flat turquoise rectangle with pale graphics'],
  [60, 'dark slim bottle with black cap'], [62, 'yellow rubber duck in sunglasses'],
  [63, 'pale yellow sponge with rounded lobes'], [64, 'pink sponge with rounded lobes'],
  [67, 'red plastic character with black round opening'], [69, 'glossy round red tomato'],
  [71, 'yellow ball of twine'], [73, 'small blue plastic tub with rim'],
  [74, 'cream white jar with a blue Vaseline label'], [75, 'small sailing ship model'],
  [76, 'multicolored faceted stained-glass ball'], [77, 'white paint tin with black HISTOR band'],
  [79, 'orange figurines on a circular brown base'],
]
const independentAbsent = [
  [50, 'tan walnut with a wrinkled shell'], [53, 'short silver cylinder'], [61, 'dark red glass with concentric sides'],
  [65, 'blue sponge with rounded lobes'], [66, 'dark glass bottle with a green stripe'], [68, 'blue plastic character with round opening'],
  [70, 'round layered beige rock'], [72, 'red and white twisted cord in a bundle'], [78, 'turquoise tin with illustrated front'],
  [80, 'small mould of pale green cones on a dark base'], [81, 'dark red block with a black round dial'],
  [82, 'red and yellow apple'], [83, 'low red faceted bowl'], [84, 'gray and white rough stone'],
  [85, 'small multicolored patchwork ball'], [86, 'striped knitted bundle with rolled ends'],
  [87, 'geometric reddish brown wooden puzzle'], [88, 'short red plastic pot with lip'],
  [89, 'white squeeze tube with a blue stripe'], [90, 'plain yellow rubber duck with orange beak'],
  [91, 'small rectangular multicolor grid toy'], [92, 'yellow bottle with white cap and red label'],
  [93, 'black high-top sneaker with white laces'], [95, 'yellow and black bottle with gray cap'],
  [98, 'small wing-shaped pale object'], [99, 'pale short jar with a light label and metallic lid'],
  [102, 'small dusty brown potato'], [106, 'clear round tub with a blue lid'], [108, 'pair of patterned brown drums'],
  [112, 'yellow round tub with green lid'],
]
// Fresh for 04.2. Neither previous split used a physical object in this set.
const modalityGallery = [
  [121, 'dark blue closed notebook with pale pages'], [125, 'plain cream mug with small handle'], [130, 'smooth orange ring'],
  [132, 'small yellow spotted cat figurine'], [135, 'blue astronaut toy with spread arms'], [136, 'burgundy open-top toy car'],
  [139, 'yellow miniature figure with blue legs'], [141, 'pink nail polish bottle with tall lid'],
  [143, 'green diamond tile with yellow pattern'], [146, 'short clear jar with white cap'],
  [148, 'red toy hatchback'], [151, 'red miniature fire engine with silver side'],
  [153, 'plain green cylindrical mug'], [155, 'white feather shuttlecock'], [156, 'round clock with red frame and white face'],
  [159, 'orange brown toy horse'], [161, 'yellow round teapot with curved spout'], [163, 'metal keys with a blue keyring'],
  [164, 'small pink basketball with black seams'], [166, 'slim metallic bottle with narrow neck'],
  [170, 'flat green evergreen tree silhouette'], [174, 'white teddy bear with a red hat'], [176, 'translucent red oval piece'],
  [181, 'wooden cube with outlined corners'], [185, 'white bottle with a blue and green label'],
  [191, 'blue plastic clothespin'], [194, 'two stacked clear containers with cream lids'],
  [195, 'dark nesting doll with a pink floral design'], [200, 'multicolor puzzle cube'], [214, 'orange notebook with white pages'],
]
const modalityAbsent = [
  [122, 'orange and gray rectangular package'], [124, 'small amber bottle with pale cap'], [126, 'yellow jar with blue cap'],
  [127, 'tan mug with dark front writing and angular spout'], [128, 'tall seasoning jar with orange label and gray cap'],
  [129, 'silver rectangular device with a dark display'], [131, 'gray rectangular plug with metal contacts'],
  [134, 'small rounded green plastic shape'], [137, 'green cylindrical packet lying sideways'],
  [138, 'small light blue toy car with curved roof'], [145, 'miniature figure with red top and blue legs'],
  [144, 'dark cylindrical vessel with orange decoration'], [154, 'white and blue toy emergency truck'],
  [157, 'white mug with a colored fruit design'], [158, 'dark green toy hatchback'], [160, 'white miniature sport utility vehicle'],
  [165, 'small blue and green globe ball'], [167, 'tiny red toy car with black wheels'], [168, 'blue bell shaped ornament'],
  [172, 'small rectangular bottle with a white ball cap'], [173, 'small white plug with two metal pins'],
  [179, 'pale squat cylinder'], [183, 'small curved red plastic piece'], [187, 'narrow white tube with blue writing'],
  [192, 'long green toy truck'], [196, 'red nesting doll with flowers'], [197, 'small olive and red nesting doll'],
  [203, 'gray plush mouse with large ears'], [208, 'silver round clock with a white dial'], [213, 'red snack cylinder with green stripe'],
]

export const modes = ['text-to-image', 'image-to-image', 'combined']
const cache = new URL('../.cache/finn-phase-041/', import.meta.url)

export function photoCorpus(split) {
  const calibration = split === 'calibration'
  const modality = split === 'modality-independent'
  const gallery = (calibration ? calibrationGallery : modality ? modalityGallery : independentGallery).map(([id, text]) => ({ id, text }))
  const missing = (calibration ? calibrationAbsent : modality ? modalityAbsent : independentAbsent).map(([id, text]) => ({ id, text }))
  const queries = [gallery, missing].flatMap((objects, group) => objects.map((object, index) => ({
    ...object, mode: modes[index % modes.length], expected: group === 0 ? object.id : null,
    angle: [10, 15, 20, 25, 30, 35][(index + Math.floor(index / 3) + group) % 6],
  })))
  return { gallery, queries }
}

async function photograph(id, angle, network) {
  const filename = `${id}_r${angle}.jpg`
  const path = new URL(filename, cache)
  let bytes = await readFile(path).catch((error) => {
    if (error.code !== 'ENOENT' || !network) throw error
  })
  if (!bytes) {
    const response = await fetch(`https://aloi.science.uva.nl/www-images/${id}/${filename}`, {
      signal: AbortSignal.timeout(15_000), redirect: 'error',
    })
    if (!response.ok) throw new Error(`ALOI object ${id} angle ${angle} returned ${response.status}`)
    bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length > 100_000 || (await sharp(bytes).metadata()).format !== 'jpeg') throw new Error('Unexpected catalog image')
    await writeFile(path, bytes, { flag: 'wx' })
  }
  return bytes
}

export async function acquirePhotographs(splits = ['calibration', 'independent']) {
  const requests = new Map()
  for (const split of splits) {
    const { gallery, queries } = photoCorpus(split)
    for (const { id } of gallery) requests.set(`${id}:0`, [id, 0])
    for (const { id, angle, mode } of queries) {
      if (mode !== 'text-to-image') requests.set(`${id}:${angle}`, [id, angle])
    }
  }
  await acquireViews([...requests.values()])
}

export async function acquireViews(queue) {
  await mkdir(cache, { recursive: true })
  const count = queue.length
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let entry = queue.shift(); entry; entry = queue.shift()) await photograph(...entry, true)
  }))
  console.log(`Cached ${count} ALOI views for evaluation. No report data sent.`)
}

// Original turntable photographs supply object identity and angle. Replace the
// studio matte and vary exposure/scale to test context sensitivity reproducibly.
export async function testPhoto(id, angle) {
  const source = await photograph(id, angle, false)
  const inputHash = createHash('sha256').update(source).digest('hex')
  const size = 224
  const { data, info } = await sharp(source).resize({ width: angle ? 187 : 204 })
    .toColourspace('srgb').removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const rgb = Buffer.alloc(size * size * 3)
  const backdrops = [[177, 153, 128], [99, 122, 131], [207, 203, 195], [152, 139, 161], [118, 132, 112], [192, 167, 171]]
  const background = backdrops[(id + (angle ? 3 : 0)) % backdrops.length]
  const offsetX = Math.floor((size - info.width) / 2) + (angle ? (id % 5 - 2) * 4 : 0)
  const offsetY = Math.floor((size - info.height) / 2) + (angle ? (id % 3 - 1) * 7 : 0)
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const u = x - offsetX
      const v = y - offsetY
      const inside = u >= 0 && u < info.width && v >= 0 && v < info.height
      const index = (v * info.width + u) * 3
      const max = inside ? Math.max(data[index], data[index + 1], data[index + 2]) : 0
      const alpha = Math.max(0, Math.min(1, (max - 17) / 18))
      const grain = ((x * 69 + y * 101 + x * y * 3 + id * 37) % 19 - 9) / 2
      const pattern = angle ? (Math.sin((x + y / 3) / 12) + Math.cos(y / 9)) * 4 : Math.sin(x / 5 + y / 32) * 3
      const exposure = angle ? .73 + id % 5 * .12 : .98
      for (let channel = 0; channel < 3; channel += 1) {
        const back = background[channel] + grain + pattern + (y - 112) / 15
        const subject = inside ? data[index + channel] * exposure * (angle ? [1.05, 1, .93][channel] : 1) : 0
        rgb[(y * size + x) * 3 + channel] = Math.round(Math.max(0, Math.min(255, back * (1 - alpha) + subject * alpha)))
      }
    }
  }
  return { image: await sharp(rgb, { raw: { width: size, height: size, channels: 3 } }).jpeg({ quality: 87 }).toBuffer(), inputHash }
}
