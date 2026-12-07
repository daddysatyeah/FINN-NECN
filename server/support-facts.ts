import type { SupportAction, SupportLanguage } from '../shared/support.ts'

// Public product facts from PROJECT_SPEC.md, narrowed to the implemented
// behavior recorded in PHASE_STATUS.md. Each localized answer is authored.
export const supportFacts = {
  lost: [
    'To report a lost item, add its name or a reference photo. Location and description are optional.',
    'పోయిన వస్తువు గురించి రిపోర్ట్ చేయడానికి దాని పేరు లేదా ఫోటో ఇవ్వండి. స్థలం, వివరాలు తప్పనిసరి కాదు.',
    'Lost report కోసం item name లేదా reference photo ఇవ్వండి. Location, description optional.',
  ],
  found: [
    'To report an item you found, add one to six photos, the item name, where you found it and where it is now.',
    'దొరికిన వస్తువును రిపోర్ట్ చేయడానికి ఒకటి నుంచి ఆరు ఫోటోలు, వస్తువు పేరు, దొరికిన స్థలం, ప్రస్తుతం ఉన్న స్థలం ఇవ్వండి.',
    'Found report కోసం ఒకటి నుంచి ఆరు photos, item name, దొరికిన location, ఇప్పుడు ఉన్న location ఇవ్వండి.',
  ],
  limit: [
    'Each photo can be at most 5,000,000 bytes.',
    'ఒక్కో ఫోటో గరిష్ఠ పరిమాణం 5,000,000 బైట్లు.',
    'ఒక్కో photo limit 5,000,000 bytes.',
  ],
  held: [
    'A report under review stays private. It has no public link, poster, QR code or campus alert.',
    'సమీక్షలో ఉన్న రిపోర్ట్ ప్రైవేట్‌గా ఉంటుంది. దానికి పబ్లిక్ లింక్, పోస్టర్, QR కోడ్ లేదా క్యాంపస్ అలర్ట్ ఉండదు.',
    'Under review report private గానే ఉంటుంది. Public link, poster, QR code లేదా campus alert ఉండదు.',
  ],
  poster: [
    'Once a lost complaint is published, you can download or share its poster in story or post format. The QR code opens the complaint’s public status.',
    'పోయిన వస్తువు రిపోర్ట్ ప్రచురించిన తర్వాత పోస్టర్‌ను స్టోరీ లేదా పోస్ట్ రూపంలో డౌన్‌లోడ్ చేసి షేర్ చేయవచ్చు. QR కోడ్ ద్వారా దాని పబ్లిక్ స్థితి కనిపిస్తుంది.',
    'Lost complaint publish అయ్యాక poster ని story లేదా post format లో download చేసి share చేయొచ్చు. QR code public status తెరుస్తుంది.',
  ],
  claim: [
    'Open the listing in Found items and choose “This is mine”. Add evidence privately so the finder can review it.',
    'దొరికిన వస్తువుల జాబితాలో ఆ వస్తువును తెరిచి “This is mine” ఎంచుకోండి. దొరికిన వ్యక్తి చూడడానికి ఆధారాలను ప్రైవేట్‌గా ఇవ్వండి.',
    'Found items లో listing తెరిచి “This is mine” ఎంచుకోండి. Finder కోసం evidence private గా ఇవ్వండి.',
  ],
  dispute: [
    'A disputed claim stays pending while the dispute is unresolved. FINN does not choose an owner automatically.',
    'వివాదం తేలే వరకు క్లెయిమ్ పెండింగ్‌లో ఉంటుంది. FINN యజమానిని తనంతట తానే నిర్ణయించదు.',
    'Dispute resolve అయ్యే వరకు claim pending. FINN owner ని automatically ఎంచుకోదు.',
  ],
  handover: [
    'FINN records a recovery after both the finder and claimant confirm the handover.',
    'వస్తువును ఇచ్చిన వ్యక్తి, తీసుకున్న వ్యక్తి ఇద్దరూ నిర్ధారించిన తర్వాతే FINN దాన్ని తిరిగి ఇచ్చినట్లు నమోదు చేస్తుంది.',
    'Finder, claimant ఇద్దరూ handover confirm చేశాకే FINN recovery నమోదు చేస్తుంది.',
  ],
  custody: [
    'You can suggest a new custody location on a found listing. The current location changes only if the finder accepts it.',
    'దొరికిన వస్తువుకు కొత్త భద్రపరిచే స్థలాన్ని సూచించవచ్చు. దొరికిన వ్యక్తి అంగీకరిస్తేనే స్థలం మారుతుంది.',
    'Found listing లో custody location suggest చేయొచ్చు. Finder accept చేస్తేనే location మారుతుంది.',
  ],
  alerts: [
    'Manage notifications in Settings. The in-app inbox works without browser notification permission. Campus alerts are opt-in and apply to published lost complaints.',
    'సెట్టింగ్స్‌లో నోటిఫికేషన్లను మార్చవచ్చు. బ్రౌజర్ అనుమతి లేకున్నా ఇన్‌బాక్స్ పనిచేస్తుంది. క్యాంపస్ అలర్ట్‌లను ఎంచుకుంటే ప్రచురితమైన పోయిన వస్తువుల రిపోర్ట్‌లు వస్తాయి.',
    'Settings లో notifications manage చేయండి. Browser permission లేకున్నా inbox పనిచేస్తుంది. Published lost complaints కోసం campus alerts opt in చేయండి.',
  ],
  ios: [
    'On a supported iPhone or iPad, add FINN to your Home Screen and open it from there before enabling browser notifications.',
    'సపోర్ట్ ఉన్న ఐఫోన్ లేదా ఐప్యాడ్‌లో FINNను హోమ్ స్క్రీన్‌కు జోడించండి. అక్కడి నుంచి తెరిచి బ్రౌజర్ నోటిఫికేషన్లను ఆన్ చేయండి.',
    'Supported iPhone లేదా iPad లో FINN ని Home Screen కి add చేసి అక్కడి నుంచి తెరవండి. ఆ తర్వాత browser notifications enable చేయండి.',
  ],
  match: [
    'Automatic AI match alerts are off. Report owners can review possible matches where available. Similarity does not prove ownership.',
    'ఆటోమేటిక్ AI మ్యాచ్ అలర్ట్‌లు ఆఫ్‌లో ఉన్నాయి. అందుబాటులో ఉన్న సంభావ్య మ్యాచ్‌లను రిపోర్ట్ ఇచ్చిన వ్యక్తి చూడవచ్చు. పోలిక యాజమాన్యానికి రుజువు కాదు.',
    'Automatic AI match alerts off లో ఉన్నాయి. Report owner కి అందుబాటులో ఉన్న possible matches కనిపిస్తాయి. Similarity ownership proof కాదు.',
  ],
  search: [
    'You can search Found items by text and sort by newest or oldest. Photo search is unavailable.',
    'దొరికిన వస్తువులను టెక్స్ట్‌తో వెతకవచ్చు. కొత్తవి లేదా పాతవి ముందుగా చూపించవచ్చు. ఫోటోతో శోధన అందుబాటులో లేదు.',
    'Found items ని text తో search చేయండి. Newest లేదా oldest sort వాడొచ్చు. Photo search available లేదు.',
  ],
  account: [
    'You can browse as a guest. To submit reports or claims, sign in with Google and complete your profile. Self-entered college details are unverified.',
    'అతిథిగా చూడవచ్చు. రిపోర్ట్ లేదా క్లెయిమ్ ఇవ్వడానికి Googleతో సైన్ ఇన్ చేసి ప్రొఫైల్ పూర్తి చేయండి. మీరే ఇచ్చిన కాలేజీ వివరాలు ధృవీకరించినవి కావు.',
    'Guest గా browse చేయొచ్చు. Reports, claims submit చేయడానికి Google sign-in చేసి profile పూర్తి చేయండి. Self-entered college details verified కావు.',
  ],
  heroes: [
    'A mutually confirmed return can earn Campus Heroes recognition for seven days. Your real name appears publicly only with your consent.',
    'ఇద్దరూ నిర్ధారించిన రిటర్న్‌కు ఏడు రోజుల క్యాంపస్ హీరోస్ గుర్తింపు రావచ్చు. మీరు అనుమతిస్తేనే మీ అసలు పేరు పబ్లిక్‌గా కనిపిస్తుంది.',
    'Mutual return confirm అయితే Campus Heroes recognition ఏడు రోజులు ఉంటుంది. మీ consent ఉంటేనే real name public గా కనిపిస్తుంది.',
  ],
  appeal: [
    'Open Moderation and appeals to see the reason for an action on your account or file an appeal. Unresolved appeals stay pending.',
    'మీ ఖాతాపై తీసుకున్న చర్యకు కారణం చూడడానికి లేదా అప్పీల్ చేయడానికి Moderation and appeals తెరవండి. తేలని అప్పీల్ పెండింగ్‌లో ఉంటుంది.',
    'Account action reason చూడడానికి లేదా appeal చేయడానికి Moderation and appeals తెరవండి. Resolve అయ్యేవరకు appeal pending.',
  ],
  misuse: [
    'You can flag a public listing under Moderation and appeals. Confirmed misuse can lead to a warning, a 24-hour restriction and then a seven-day restriction for continued misuse. Browsing remains available.',
    'పబ్లిక్ లిస్టింగ్‌పై Moderation and appealsలో ఫిర్యాదు చేయవచ్చు. నిర్ధారించిన దుర్వినియోగానికి హెచ్చరిక, మళ్లీ చేస్తే 24 గంటలు, ఆ తర్వాత ఏడు రోజుల పరిమితి ఉంటుంది. చూసే అవకాశం కొనసాగుతుంది.',
    'Public listing ని Moderation and appeals లో flag చేయొచ్చు. Confirmed misuse కి warning, repeat అయితే 24-hour restriction, మళ్లీ అయితే seven-day restriction. Browsing అందుబాటులో ఉంటుంది.',
  ],
} satisfies Record<string, readonly [string, string, string]>

export type SupportFact = keyof typeof supportFacts
export const isSupportFact = (value: unknown): value is SupportFact =>
  typeof value === 'string' && Object.hasOwn(supportFacts, value)

export function supportAnswer(facts: SupportFact[], language: SupportLanguage) {
  return facts.map((fact) => supportFacts[fact][language === 'en' ? 0 : language === 'te' ? 1 : 2]).join(' ')
}

const routes: Partial<Record<SupportFact, SupportAction>> = {
  lost: 'lost', found: 'found', held: 'reports', poster: 'reports', claim: 'browse',
  custody: 'browse', search: 'browse', handover: 'reports', dispute: 'reports', alerts: 'notifications',
  ios: 'settings', match: 'reports', account: 'profile', heroes: 'heroes', appeal: 'moderation', misuse: 'moderation',
}

export function supportActions(facts: SupportFact[]) {
  return [...new Set(facts.flatMap((fact) => routes[fact] ? [routes[fact]] : []))].slice(0, 2)
}
