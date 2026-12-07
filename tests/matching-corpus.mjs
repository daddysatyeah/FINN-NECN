import sharp from 'sharp'

const pigment = { red: '#bd3038', orange: '#dc7030', yellow: '#d7ac30', green: '#33894a',
  blue: '#3266bb', purple: '#78499b', pink: '#cc5692' }
const subjects = [
  ['backpack', 'zipper and front pocket'],
  ['water bottle', 'screw-top lid'],
  ['calculator', 'small screen and button grid'],
  ['headphones', 'padded ear cups'],
  ['wallet', 'folded cover'],
  ['umbrella', 'curved handle'],
  ['notebook', 'paper pages'],
  ['pencil case', 'long zippered pouch'],
]
const layouts = [
  [['red', 'blue'], ['green', 'orange'], ['purple', 'blue'], ['red', 'green'],
    ['yellow', 'pink'], ['blue', 'purple'], ['green', 'red'], ['orange', 'blue']],
  [['yellow', 'green'], ['blue', 'purple'], ['orange', 'green'], ['yellow', 'purple'],
    ['red', 'blue'], ['orange', 'pink'], ['blue', 'yellow'], ['purple', 'red']],
]

function body(kind, variant) {
  const edge = '#2d3034'
  const seam = '#626469'
  const soft = '#e4dfd4'
  switch (kind) {
    case 'backpack': return `<path d="M100 62q0-23 18-23h20q18 0 18 23" fill="none" stroke="${edge}" stroke-width="10"/>
      <path d="M69 107q0-46 ${44+variant} -51h33q42 9 43 51l9 80q1 28-26 28H81q-28 0-25-26z" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <path d="M76 120q52-18 110 0" fill="none" stroke="${edge}" stroke-width="5"/>
      <rect x="79" y="140" width="98" height="${53+variant}" rx="14" fill="url(#shell)" stroke="${edge}" stroke-width="3"/>
      <path d="M86 156h84m-7 0v17" stroke="${soft}" stroke-width="3"/>`
    case 'water bottle': return `<rect x="107" y="40" width="43" height="37" rx="9" fill="${edge}"/>
      <path d="M104 66v16q-${24+variant} 12-26 41v67q0 25 24 29h52q25-4 25-28v-68q-2-28-26-41V66z" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <path d="M89 127v63m62-72v71" stroke="#fff" stroke-opacity=".34" stroke-linecap="round" stroke-width="7"/>
      <path d="M111 44v20m11-20v20m11-20v20m11-20v20" stroke="${seam}" stroke-width="3"/>`
    case 'calculator': return `<rect x="${69-variant}" y="41" width="${118+2*variant}" height="174" rx="13" fill="url(#shell)" stroke="${edge}" stroke-width="5"/>
      <rect x="83" y="60" width="90" height="36" rx="4" fill="#a7b5aa"/>
      <path d="M133 70h24m-18 9h18m-24 8h22" stroke="#333b32" opacity=".68"/>
      ${Array.from({ length: 20 }, (_, i) => `<rect x="${80 + i%4*25}" y="${110+Math.floor(i/4)*19}" width="20" height="13" rx="2" fill="${i>15?soft:edge}" opacity=".87"/>`).join('')}`
    case 'headphones': return `<path d="M67 151v-27q0-${66+variant} 60-${66+variant} 62 0 62 ${66+variant}v27" fill="none" stroke="${edge}" stroke-width="22"/>
      <path d="M67 142v-18q0-${66+variant} 60-${66+variant} 62 0 62 ${66+variant}v18" fill="none" stroke="url(#shell)" stroke-width="13"/>
      <rect x="48" y="128" width="46" height="77" rx="17" fill="url(#shell)" stroke="${edge}" stroke-width="5"/>
      <rect x="163" y="128" width="46" height="77" rx="17" fill="url(#shell)" stroke="${edge}" stroke-width="5"/>
      <path d="M81 146v44m93-44v44" stroke="${edge}" stroke-width="6" stroke-linecap="round"/>`
    case 'wallet': return `<rect x="47" y="${77-variant}" width="162" height="${100+2*variant}" rx="16" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <rect x="56" y="${84-variant}" width="146" height="${86+2*variant}" rx="11" fill="none" stroke="${soft}" stroke-opacity=".53" stroke-dasharray="4 4"/>
      <path d="M66 104h128m-118 17h112" stroke="${edge}" stroke-opacity=".44" stroke-width="3"/>
      <rect x="159" y="125" width="47" height="27" rx="9" fill="url(#shell)" stroke="${edge}" stroke-width="2"/><circle cx="178" cy="139" r="4" fill="${soft}"/>`
    case 'umbrella': return `<path d="M39 133q12-${78+variant} 89-${82+variant} 80 7 90 ${82+variant}q-31-15-56 0-32-17-65 0-24-15-58 0z" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <path d="M128 52q26 23 33 78m-33-78q-25 23-32 78m32-78v78" stroke="${edge}" opacity=".6" fill="none" stroke-width="3"/>
      <path d="M128 125v66q0 28 26 19 10-3 12-16" fill="none" stroke="${edge}" stroke-linecap="round" stroke-width="7"/>`
    case 'notebook': return `<rect x="64" y="${48-variant}" width="133" height="${164+2*variant}" rx="8" fill="${soft}" stroke="${edge}" stroke-width="4"/>
      <path d="M64 52q0-7 9-7h109q10 0 10 10v143H73q-10 0-10-10z" fill="url(#shell)" stroke="${edge}" stroke-width="3"/>
      <path d="M80 48v148m16-94h70m-70 12h38" stroke="${soft}" stroke-opacity=".76" stroke-width="3"/>
      <path d="M70 204h115" stroke="${edge}" stroke-opacity=".42" stroke-width="2"/>`
    case 'pencil case': return `<rect x="38" y="${91-variant}" width="181" height="${76+2*variant}" rx="29" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <path d="M52 111h151" stroke="${edge}" stroke-width="4"/><path d="M57 111h142" stroke="${soft}" stroke-dasharray="2 3" stroke-width="3"/>
      <rect x="181" y="107" width="17" height="9" rx="2" fill="${edge}"/>
      <path d="M80 142h68" stroke="${soft}" opacity=".2" stroke-width="7" stroke-linecap="round"/>`
    case 'mug': return `<path d="M159 83q66-24 62 25-3 38-58 45" fill="none" stroke="url(#shell)" stroke-width="17"/>
      <path d="M65 68h108l-12 102q-4 26-43 26-37 0-43-26z" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <ellipse cx="119" cy="68" rx="54" ry="18" fill="#bab0a1" stroke="${edge}" stroke-width="5"/>`
    case 'shoe': return `<path d="M46 157q4-23 49-29l25-54q17-8 31 12l31 48q24 17 40 21l3 20-14 12H60q-14 0-17-16z" fill="url(#shell)" stroke="${edge}" stroke-width="5"/>
      <path d="M49 173q51 8 170 0" fill="none" stroke="${soft}" stroke-width="10"/><path d="M105 124h60m-66 12h70" stroke="${edge}" stroke-width="4"/>`
    case 'computer mouse': return `<path d="M66 134q0-72 62-76 62 4 62 76v21q-7 57-62 58-53-2-62-58z" fill="url(#shell)" stroke="${edge}" stroke-width="4"/>
      <path d="M67 117h122m-61-58v60" stroke="${edge}" stroke-width="4"/><rect x="122" y="79" width="12" height="24" rx="5" fill="${edge}"/>`
    default: return `<path d="M49 144q4-69 77-76 65 6 78 70l27 18q-13 24-50 16-57-10-132-6z" fill="url(#shell)" stroke="${edge}" stroke-width="5"/>
      <path d="M83 144q5-49 41-75m43 81q-8-58-41-81" fill="none" stroke="${seam}" stroke-width="3"/>`
  }
}

export async function renderItem(item, view) {
  const turn = view === 'gallery' ? -8 + item.shape : 10 - item.shape * .75
  const shift = view === 'gallery' ? -9 : 10
  const backdrop = view === 'gallery' ? '#d1cfcb' : '#e3ded1'
  const variant = view === 'gallery' ? item.shape : item.shape + 2
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256">
  <defs><linearGradient id="shell" x2="1" y2="1"><stop stop-color="${pigment[item.hue]}"/><stop offset="1" stop-color="${pigment[item.hue]}" stop-opacity=".80"/></linearGradient>
  <filter id="shadow"><feGaussianBlur stdDeviation="6"/></filter></defs>
  <rect width="256" height="256" fill="${backdrop}"/>
  <path d="M0 218 256 202v54H0Z" fill="#a6a39b" opacity=".22"/>
  <ellipse cx="${129+shift}" cy="202" rx="70" ry="14" fill="#373632" opacity=".29" filter="url(#shadow)"/>
  <g transform="translate(${shift} 0) rotate(${turn} 128 128) scale(${view === 'gallery' ? '1 1' : '.96 .98'})">
  ${body(item.kind, variant)}</g></svg>`
  return sharp(Buffer.from(svg)).jpeg({ quality: view === 'gallery' ? 87 : 74 }).toBuffer()
}

export function corpus(split) {
  const tuning = split === 'calibration'
  const prefix = tuning ? 'cal' : 'hold'
  const gallery = subjects.flatMap(([kind], index) => layouts[tuning ? 0 : 1][index].map((hue, slot) => ({
    id: `${prefix}-${index}-${slot}`, kind, hue, shape: (index + 3 * slot + (tuning ? 1 : 4)) % 9,
  })))
  const queries = []
  const modes = ['text-to-image', 'image-to-image', 'combined']
  for (const [index, [kind, detail]] of subjects.entries()) {
    if (tuning && index >= 6) break
    for (const [number, mode] of modes.entries()) {
      const item = gallery[2 * index + (index + number) % 2]
      queries.push({ id: `${prefix}-positive-${index}-${number}`, mode, expected: item.id,
        ...(mode !== 'image-to-image' ? { text: `${item.hue} ${kind} with ${detail}` } : {}),
        ...(mode !== 'text-to-image' ? { photo: item } : {}) })
    }
  }
  const missing = ['mug', 'shoe', 'computer mouse', 'hat']
  const impossible = tuning ? [2, 0, 7] : [1, 3, 5]
  for (const [slot, mode] of modes.entries()) {
    const index = impossible[slot]
    const kind = subjects[index][0]
    const different = Object.keys(pigment).find((hue) => !gallery.slice(2 * index, 2 * index + 2).some((item) => item.hue === hue))
    const absent = [
      { kind: missing[slot], hue: tuning ? 'pink' : 'green', shape: 5 + slot },
      { kind, hue: different, shape: 8 - slot },
      { kind: missing[(slot+1)%missing.length], hue: tuning ? 'orange' : 'purple', shape: 1 + slot },
    ]
    if (!tuning) absent.push({ kind, hue: gallery[2 * index].hue, shape: 15 })
    for (const [number, item] of absent.entries()) {
      queries.push({ id: `${prefix}-no-match-${slot}-${number}`, mode, expected: null,
        ...(mode !== 'image-to-image' ? { text: `${item.hue} ${item.kind}${number === 3 ? ' with a different closure' : ''}` } : {}),
        ...(mode !== 'text-to-image' ? { photo: item } : {}) })
    }
  }
  return { gallery, queries }
}
