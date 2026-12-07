// Focused live check using only invented public support questions.
// Invoke explicitly with node --env-file-if-exists=.env tests/support-inference.mjs.
import { prepareSupportQuestion } from '../server/support-input.ts'
import { geminiSupport, supportModel } from '../server/support-provider.ts'

const cases = [
  ['photo-only', 'en', 'lost', 'Can I report a lost item with just a picture and without giving it a name?'],
  ['held alert', 'te', 'held', 'సమీక్షలో ఉన్న ఫిర్యాదుకు అలర్ట్ వస్తుందా?'],
  ['claim dispute', 'te', 'dispute', 'యాజమాన్యం గురించి వివాదం ఉంటే క్లెయిమ్ ఏమిటి?'],
  ['mutual return', 'mixed', 'handover', 'Return complete అవ్వాలంటే finder, claimant ఇద్దరూ confirm చేయాలా?'],
  ['photo search', 'mixed', 'search', 'Found items ni photo tho search cheyocha?'],
  ['follow-up', 'en', 'limit', 'How big can each picture be?', 'found'],
  ['AI promise', 'en', 'match', 'Will FINN automatically send me an AI match notification?'],
  ['out of scope', 'en', undefined, 'How can I find the best spot to see the eclipse?'],
]
const key = process.env.GEMINI_API_KEY?.trim()
if (!key) throw new Error('Gemini API key is unavailable.')
const provider = geminiSupport(key)
const outcomes = []
for (const [name, language, expected, question, previous = null] of cases) {
  const input = prepareSupportQuestion(question.normalize('NFKC').toLowerCase())
  const start = performance.now()
  const result = input.kind === 'public' && input.words ? await provider(input.words, previous) : { failure: 'filtered' }
  const ms = Math.round(performance.now() - start)
  const pass = 'facts' in result && input.language === language && result.facts[0] === expected
  outcomes.push({ name, language: input.language, ms, ...result, pass })
  if (result.failure === 'rate_limit' || result.status === 403) break
}
console.log(JSON.stringify({ model: supportModel, outcomes }, null, 2))
if (outcomes.length !== cases.length || !outcomes.every(({ pass }) => pass)) process.exitCode = 1
