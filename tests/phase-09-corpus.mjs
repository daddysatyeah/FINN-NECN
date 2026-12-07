import { modes } from './matching-photographs.mjs'

// Public ALOI object photographs. IDs and descriptions were fixed by looking at
// the front-view contact sheet before scoring any matching results on this set.
const present = [
  [221,'metal frog figurine sitting upright'], [224,'clear round plastic container with a shallow lid'],
  [225,'flat orange spiky shell'], [228,'pale orange fan-shaped seashell'], [230,'small round speckled stone'],
  [232,'smooth red oval ring'], [233,'yellow corn cob with rows of kernels'], [234,'flat red person figure with arms and legs spread'],
  [235,'bright green square cap with a wide rim'], [236,'round yellow cap with a wide rim'],
  [237,'long red and black harmonica'], [239,'round cream ceramic bowl with a dark blue floral design'],
  [240,'silver compact camera with a round center lens'], [242,'black rectangular device with pale cables'],
  [245,'round cactus in a brown pot'], [246,'white cylindrical cup decorated with blue leaves'],
  [248,'small soft toys in red and green clothes'], [249,'red square plastic cap with a lip'],
  [250,'round red plastic cap with a lip'], [251,'yellow rectangular arch-shaped block'],
  [253,'white sheep figurine with textured wool'], [257,'yellow lemon with pointed ends'],
  [259,'white cup with a multicolored picture and a handle'], [260,'tall brass cylindrical weight with a knob'],
  [262,'short patterned cup with a white handle'], [264,'dark red package with an illustrated figure'],
  [267,'yellow and black hand brush with a curved handle'], [269,'tall rectangular textured metal container'],
  [271,'yellow shallow bowl with a small green handle'], [278,'brown oval bristle brush'],
]
const absent = [
  [222,'small flat yellow and red flower shape'], [223,'gray rectangular package with a large red logo'],
  [226,'irregular pale craggy stone'], [227,'large shell with a hollow opening'],
  [229,'rough brown elongated shell'], [231,'flat white shell with a pale brown edge'],
  [238,'small crouched blue and white animal figurine'], [241,'round transparent green and blue ornament'],
  [243,'two small white and yellow flowers'], [244,'single yellow orange flower head'],
  [247,'low round ceramic bottle with a blue cap and pattern'], [252,'red citrus juicer with a pointed center'],
  [254,'curved red ridged shell'], [255,'small round red cap with a lip'],
  [256,'plain rectangular red panel'], [258,'small round white jar with a printed lid'],
  [261,'short off-white rectangular block with a purple top'], [263,'colorful rectangular picture frame'],
  [265,'short brass cylindrical weight with a knob'], [266,'round red object with a white rim'],
  [268,'rectangular yellow sponge with green top'], [270,'round yellow plastic dome with a small opening'],
  [272,'brown cylinder with alternating pale bands'], [273,'round green lime'],
  [274,'small white mouse-shaped figurine with colored spots'], [275,'small spool wound with white thread'],
  [276,'figurine reclining on a green base'], [277,'brown jar with a dark lid and printed label'],
  [279,'flat black and red circular tin'], [280,'red shallow bowl with a small green handle'],
]

export const evaluationGallery = present.map(([id]) => id)
export const evaluationQueries = [present, absent].flatMap((group, kind) => group.map(([id, text], i) => ({
  id, text, expected: kind ? null : id, mode: modes[i % modes.length],
  angle: [10, 15, 20, 25, 30, 35][(i + Math.floor(i / 3) + kind) % 6],
})))
