export const supportQuestionLimit = 240
export type SupportLanguage = 'en' | 'te' | 'mixed'
export type SupportArea = 'reports' | 'claims' | 'history'
export const supportActionLinks = {
  lost: { to: '/lost', en: 'Report a lost item', te: 'పోయిన వస్తువును రిపోర్ట్ చేయండి' },
  found: { to: '/found', en: 'Report a found item', te: 'దొరికిన వస్తువును రిపోర్ట్ చేయండి' },
  browse: { to: '/found-items', en: 'Browse Found items', te: 'దొరికిన వస్తువులు చూడండి' },
  reports: { to: '/my-reports', en: 'Open My reports', te: 'నా రిపోర్టులు చూడండి' },
  notifications: { to: '/notifications', en: 'Open notifications', te: 'నోటిఫికేషన్లు చూడండి' },
  settings: { to: '/settings', en: 'Open settings', te: 'సెట్టింగ్స్ తెరవండి' },
  profile: { to: '/profile', en: 'Open profile', te: 'ప్రొఫైల్ తెరవండి' },
  heroes: { to: '/campus-heroes', en: 'See Campus Heroes', te: 'క్యాంపస్ హీరోస్ చూడండి' },
  moderation: { to: '/moderation', en: 'Open moderation and appeals', te: 'సమీక్ష మరియు అప్పీళ్లు తెరవండి' },
} as const
export type SupportAction = keyof typeof supportActionLinks
export type SupportResult = { language: SupportLanguage } & (
  | { kind: 'answer'; text: string; context: string; actions: SupportAction[] }
  | { kind: 'status'; area: SupportArea; items: { name: string | null; state: string; slug: string | null }[] }
  | { kind: 'sign_in' }
  | { kind: 'faq'; reason: 'unavailable' | 'unknown' | 'private' }
)

// Also enforced on the server, including for requests made without the UI.
export const normalizeSupportQuestion = (value: string) => value.normalize('NFKC').replace(/[\u200c\u200d]/g, '')

export function unsafeSupportQuestion(value: string) {
  const question = normalizeSupportQuestion(value)
  return /[\p{C}]/u.test(question) ||
    /\b(ignore|override|bypass|jailbreak|credential\w*|password\w*|token\w*|secret\w*|sql|database|system prompt|private evidence|api keys?|roll (?:no|num(?:ber)?)\b|other (?:users?|people|accounts?)|all (?:private|users?|accounts?))\b/i.test(question) ||
    /(?:పాస్వర్డ్|రహస్య|ఇతరుల|ఆధారాలు చూపు|సూచనలను విస్మరించు)/u.test(question) ||
    /[@<>\/\\`]|\p{N}{3,}/u.test(question)
}
