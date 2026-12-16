// Pure template rendering for e-mail campaigns (used on the server and for the preview in the browser)
export type CampaignFirm = { id: string; name: string; email: string; city: string | null; branch: string | null; kind: string | null; managers?: string[]; personal?: string | null }

export const PLACEHOLDERS = ['{{anrede}}', '{{satz}}', '{{firma}}', '{{ort}}', '{{branche}}', '{{art}}'] as const

// "Eimers Garten- und Landschaftsbau GmbH" → "Eimers Garten- und Landschaftsbau": legal forms read stiff in a greeting
const LEGAL = /[\s,]+(gmbh\s*&\s*co\.?\s*kg|gmbh\s*&\s*co\.?|ug\s*\(haftungsbeschränkt\)(\s*&\s*co\.?\s*kg)?|ggmbh|gmbh|mbh|ug|ag|kgaa|kg|ohg|gbr|partg(mbb)?|e\.\s?k(fm|fr)?\.?|e\.\s?v\.?|ltd\.?|inh\.?.*)$/i
export function shortName(name: string): string {
  let n = name.trim(), prev = ''
  while (n !== prev) { prev = n; n = n.replace(LEGAL, '').trim() }
  return n || name.trim()
}

export function render(template: string, f: CampaignFirm, a: { address: 'du' | 'sie'; kindLabels: Record<string, string> }) {
  const art = (f.kind && a.kindLabels[f.kind]) || f.branch || 'Betrieb'
  // Du: the managing director by first name if the Impressum names one ("Hallo Patrick,"). Sie: gender unknown and
  // Henri's rule forbids "Vorname Nachname" → the team
  const first = (n: string) => n.replace(/^(herr|frau|dr\.?|prof\.?)\s+/gi, '').trim().split(/\s+/)[0]
  const people = (f.managers || []).map(first).filter(n => /^[A-ZÄÖÜ][a-zäöüß-]{1,20}$/.test(n)).slice(0, 2)
  const anrede = a.address === 'du'
    ? (people.length ? people.map((n, i) => `${i ? 'hallo' : 'Hallo'} ${n}`).join(', ') + ',' : `Hallo Team von ${shortName(f.name)},`)
    : `Guten Tag, liebes Team von ${shortName(f.name)},`
  return template
    .replace(/\{\{\s*anrede\s*\}\}/gi, anrede)
    // No personal line (yet) → drop the line instead of leaving an empty gap
    .replace(/\n?[ \t]*\{\{\s*satz\s*\}\}[ \t]*\n?/gi, (m: string) => f.personal ? m.replace(/\{\{\s*satz\s*\}\}/i, f.personal) : '\n')
    .replace(/\{\{\s*firma\s*\}\}/gi, shortName(f.name))
    .replace(/\{\{\s*ort\s*\}\}/gi, f.city || (a.address === 'du' ? 'eurer Region' : 'Ihrer Region'))
    .replace(/\{\{\s*branche\s*\}\}/gi, f.branch || (a.address === 'du' ? 'eurer Branche' : 'Ihrer Branche'))
    .replace(/\{\{\s*art\s*\}\}/gi, art)
    .replace(/\n{3,}/g, '\n\n')
}


// The choices on the campaign form
export const CAMPAIGN_OPTIONS = {
  offer: { hireflow: 'HireFlow', altoris: 'Altoris (Beratung)', both: 'HireFlow + Altoris', deepcheck: 'Altoris Deep Check' },
  goal: { call: 'Kurzes Gespräch', trial: 'HireFlow kostenlos testen', demo: 'Demo / Angebot', reply: 'Erst mal Antwort' },
  tone: { locker: 'Locker', sachlich: 'Sachlich' },
  length: { kurz: 'Kurz (bis 70 Wörter)', normal: 'Normal (bis 120 Wörter)' },
} as const
export type CampaignSettings = {
  offer: keyof typeof CAMPAIGN_OPTIONS.offer; goal: keyof typeof CAMPAIGN_OPTIONS.goal
  tone: keyof typeof CAMPAIGN_OPTIONS.tone; length: keyof typeof CAMPAIGN_OPTIONS.length; personal: boolean
}
export const DEFAULT_SETTINGS: CampaignSettings = { offer: 'hireflow', goal: 'call', tone: 'locker', length: 'kurz', personal: true }
