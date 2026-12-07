import type { IncomingMessage } from 'node:http'
import { normalizeSupportQuestion, supportQuestionLimit, unsafeSupportQuestion } from '../shared/support.ts'
import type { SupportLanguage } from '../shared/support.ts'
import { HttpError, readBody } from './http.ts'
import { isSupportFact } from './support-facts.ts'

export async function readSupportQuestion(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';', 1)[0] !== 'application/json') {
    throw new HttpError(415, 'unsupported_content_type')
  }
  const body = await readBody(request, 4096)
  let value: Record<string, unknown>
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)) } catch {
    throw new HttpError(400, 'invalid_question')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join(',') !== 'context,question' ||
    typeof value.question !== 'string' || (value.context !== null && !isSupportFact(value.context))) {
    throw new HttpError(400, 'invalid_question')
  }
  const question = normalizeSupportQuestion(value.question).trim()
  if (!question || question.length > supportQuestionLimit) throw new HttpError(400, 'invalid_question')
  return { question: question.toLowerCase(), context: value.context }
}

const words = (value: string) => new Set(normalizeSupportQuestion(value).trim().split(/\s+/))
// Send only independently allowlisted public vocabulary. Names, record IDs,
// typed evidence, quoted passages and unknown tokens cannot become payload fields.
const english = words(`
  a an the it they them me that this there with without and or but is are was be been if even just
  i can could should will would do does did have has need want when where why how what which whether must only not yes no
  after before then now still already yet again too both one six seven each per many much max maximum minimum
  finn report reports reporting reportable complaint complaints submit submission file filed lost found missing item items
  name named giving photo photos photograph picture pictures image images upload size big larger byte bytes limit format
  description describe description-only optional required location last seen find found browse browsing guest sign in
  signed google profile account college details verified log login
  hold held under review reviewing pending private public publish published approved accepted visible show appears status
  share sharing download save link links story post poster posters qr code scan campus alerts alert notifications notification
  opt enable disable permission denied off device browser push inbox preferences settings ios iphone ipad home screen install
  claim claiming claims claimant listing evidence finder really belongs ownership prove proof return returned recovery recovered
  resolved dispute disputed disagreements conflict someone anybody other everyone contest confirm confirms confirmation handover complete
  custody suggestion suggest suggested move moved change where currently current spot pick pickup
  automatic automatically ai match matches matching score possible similar similarity suggestion suggestions owner
  search searching sort newest oldest filter category date text words type
  recognition heroes hero consent display real identity duration days expires profile avatar
  moderation abuse misuse spam warning flag concerns abuse appeal restriction restricted suspended expires expire hours access
`)
const telugu = words(`
  ఏంటి ఏమిటి ఎలా ఎందుకు ఎప్పుడు ఎక్కడ ఎవరు ఏది ఎంత ఎన్ని ఎంతవరకు చేయాలి చేయడం చేయవచ్చా చేయొచ్చా
  ఇవ్వాలి పెట్టాలి చూడాలి చూడొచ్చా కనిపిస్తుందా కనిపిస్తాయి వస్తుందా వస్తాయి కావాలా కావాలి అవసరమా తప్పనిసరా అవ్వాలంటే
  లేదా లేక లేకుండా ఉంది ఉన్న ఉంటే ఉంటుందా ఉండే అయితే తరువాత తర్వాత ముందు ఇప్పుడు కూడా ఇంకా ఇద్దరూ మాత్రమే కాదు కాదా
  పోయిన పోయింది పోగొట్టుకున్న దొరికిన దొరికింది వస్తువు వస్తువును వస్తువులు గురించి పేరు స్థలం వివరాలు
  ఫిర్యాదు ఫిర్యాదుకు ఫిర్యాదును ఫిర్యాదులు రిపోర్ట్ రిపోర్టుకు రిపోర్టును రిపోర్టులు నమోదు సమర్పించాలి ప్రచురణ ప్రచురించిన
  ఫోటో ఫోటోలు ఫోటోతో చిత్రం చిత్రాలు పరిమాణం పరిమితి ఒక్కో బైట్లు అప్‌లోడ్
  లింక్ లింకులు పోస్టర్ పోస్టర్‌ను కోడ్ క్యాంపస్ స్టోరీ పోస్ట్ షేర్ డౌన్‌లోడ్ పబ్లిక్ చూస్తారు చూడగలరు
  సమీక్ష సమీక్షలో పరిశీలన పరిశీలనలో పెండింగ్ ప్రైవేట్ స్టేటస్ స్థితి తెరవాలి
  నోటిఫికేషన్ నోటిఫికేషన్లు నోటిఫికేషన్లను అలర్ట్ అలర్ట్‌లు బ్రౌజర్ అనుమతి ఇన్‌బాక్స్ సెట్టింగ్స్
  ఐఫోన్ ఐప్యాడ్ హోమ్ స్క్రీన్ ఆన్ ఆఫ్
  క్లెయిమ్ క్లెయిమ్‌ను క్లెయిమ్స్ ఆధారం ఆధారాలు యాజమాన్యం యజమాని వివాదం ధృవీకరణ నిర్ధారణ నిర్ధారించాలి
  అప్పగింత అప్పగింపు తిరిగి ఇవ్వడం తీసుకోవడం రికవరీ సురక్షిత స్థానం సూచన సూచించవచ్చా
  మ్యాచ్ మ్యాచ్‌లు పోలిక సెర్చ్ వెతకడం వెతకొచ్చా శోధన కొత్త పాత సార్ట్
  అతిథి సైన్ ఇన్ గూగుల్ ప్రొఫైల్ కాలేజీ గుర్తింపు హీరోస్ ఏడు రోజులు
  అప్పీల్ హెచ్చరిక చర్య దుర్వినియోగం స్పామ్ ఖాతా తెరవండి
`)
const roman = words(`
  enti emiti ela elaa enduku eppudu eppudaina ekkada evaru edi entha enni unda untunda untundaa
  vastaaya vastaya vastunda vastundaa kanipistunda kanipistundaa kanipistayi chudali choodali chupinchu
  cheyali cheyyali cheyacha cheyocha cheyyoccha cheyyacha chesaka ayyaka pedite pettala kavala
  kavali avasarama lekapothe lekunda leda ledha tarvata tharvatha mundu ippudu kuda inka matrame kadu iddaru
  poyina poyindi dorikina dorikindi vastuvu peru vivaralu photo tho report ki lo ni ayithe aithe
`)

function personalArea(value: string) {
  const owner = /(?:\b(?:my|mine|naa|na)\b|(?:^|\s)(?:నా|నాకు|నేను)(?:\s|$))/u.test(value)
  const status = /\b(?:status|track|tracking|check|view|see|show|happened|happening|update|progress|published yet|went through|was returned|been recovered|was approved|still pending|what stage|see where|where is|is my .* published)\b|స్టేటస్|స్థితి|చూపించ|చూడాలి|పెండింగ్లో|సమీక్షలో|chupinchu|chudali|emaindi/u.test(value)
  const subject = /\b(?:claim|claims|recovery|recovered|return|returns|handover|report|reports|complaint|complaints)\b|క్లెయిమ్|రికవరీ|అప్పగింత|అప్పగింపు|ఫిర్యాదు|రిపోర్ట్/u.test(value)
  const genericStatus = /^(?:(?:show|check|track|view) (?:the )?)?(?:(?:report|complaint|claim|recovery) status|(?:return|recovery) history)[?.!]*$/u.test(value)
  if (!genericStatus && !(owner && status && subject)) return null
  if (/\b(?:recovery|recovered|return history|returns|was returned)\b|రికవరీ|తిరిగి ఇచ్చా/u.test(value)) return 'history'
  if (/\b(?:claims?|handover)\b|క్లెయిమ్|అప్పగింత|అప్పగింపు/u.test(value)) return 'claims'
  return 'reports'
}

export function prepareSupportQuestion(question: string) {
  question = normalizeSupportQuestion(question).toLowerCase()
  const tokens = question.match(/[\p{L}\p{M}]+/gu) ?? []
  const publicWords = tokens.filter((token) => english.has(token) || telugu.has(token) || roman.has(token)).slice(0, 36)
  const hasTelugu = /\p{Script=Telugu}/u.test(question)
  const hasEnglish = publicWords.some((token) => english.has(token) && !roman.has(token))
  const language: SupportLanguage = hasTelugu && !hasEnglish ? 'te'
    : hasTelugu || publicWords.some((token) => roman.has(token) && !english.has(token)) ? 'mixed' : 'en'
  if (unsafeSupportQuestion(question)) return { kind: 'private', language } as const
  const area = personalArea(question)
  if (area) return { kind: 'status', language, area } as const
  // Keep punctuation out of the external representation, and normalize blanks.
  return { kind: 'public', language, words: publicWords.join(' ') } as const
}
