// ICP fit of a "Heiße Firma": SMEs and growing startups in DACH, industry first.
// Size counts only when it is known (website/Impressum, BA job ad, Northdata or set by hand) – no guessing.

export type SizeKey = 'small' | 'mid' | 'large' | 'enterprise'

// Points by employee count: 10–249 is the ICP. Henri 2026-12-15: groups with thousands of staff are no use at all
// (hundreds of contacts on LinkedIn) → from 1,000 the score is 0, i.e. they leave the top list; 250–999 far back.
export const CORPORATE_SIZE = 1000
export function sizeAdjust(employees: number | null | undefined): number {
  if (employees == null || !(employees > 0)) return 0
  if (employees < 10) return -10
  if (employees < 250) return 15
  if (employees < 500) return -15
  if (employees < CORPORATE_SIZE) return -40
  return -100
}
const BUCKET_POINTS: Record<SizeKey, number> = { small: 10, mid: 15, large: -30, enterprise: -100 }

// Wikidata only counts when the entry's name really is this company (an older loose match took "Müller" the drugstore
// for "Müller – Die lila Logistik"): the label must not be a single word shorter than the company's core name
export function wikidataTrusted(w: any, name?: string): boolean {
  if (!w?.employees) return false
  if (!name || !w.label) return true
  const words = (x: string) => coreName(x).toLowerCase().replace(/[^a-z0-9äöüß]+/g, ' ').trim().split(' ').filter(Boolean)
  const a = words(name), b = words(w.label)
  return !(b.length === 1 && a.length >= 3)
}

export function knownEmployees(enrichment: any, name?: string): number | null {
  const wd = wikidataTrusted(enrichment?.wikidata, name) ? enrichment.wikidata.employees : null
  // Register data and Wikidata first – the website number is read from free text and sometimes wrong ("26" for a hospital group)
  const n = enrichment?.northdata?.employees ?? wd ?? enrichment?.impressum?.employees ?? null
  return n != null && n > 0 ? n : null
}

// Final score = hiring score (stored as hiring.baseScore) + size points + what was learned from decisions (hiring.learned)
export function finalScore(base: number, enrichment: any, learned = 0, name?: string): number {
  const n = knownEmployees(enrichment, name)
  const manual = enrichment?.sizeManual as SizeKey | undefined
  const d = n != null ? sizeAdjust(n) : manual && manual in BUCKET_POINTS ? BUCKET_POINTS[manual] : 0
  return Math.max(0, Math.min(100, Math.round(base + d + learned)))
}

// Placement / staffing wording the hard filter does not catch → far back for now (talk to industry first)
export const AGENCY_SOFT = /placement|talents?\b|staffing|workforce|personnel|interim|vermittlung|outsourcing|karriere|career|jobs?\b|recruiting|personal(?!is)/i

// ---------- foreign legal form / group subsidiary ----------
// "DP World Logistics Germany B. V. & Co. KG": a Dutch B.V. as general partner plus a country word → German arm of an
// international group. A foreign form alone is weaker evidence: some German SMEs use "Ltd. & Co. KG" or "B.V. & Co. KG".
const FOREIGN_FORM = /\b(b\.?\s?v|n\.?\s?v|s\.?\s?[aà]\.?\s?r\.?\s?l|s\.?\s?p\.?\s?a|s\.?\s?a\.?\s?s|s\.?\s?a|a\/s|aps|oy|inc|corp(oration)?|llc|ltd|limited|plc|pte|pty)\b\.?/i
const COUNTRY_WORD = /\b(germany|deutschland|austria|österreich|schweiz|switzerland|suisse|dach|europe|emea|central europe)\s*$|\s(de|at|ch)$/i
const GROUP_WORD = /\b(international|global|worldwide)\b/i // "Group" / "Gruppe" alone is common among SMEs (Eberhardt Service Group) → left to learning
const GERMAN_LEGAL = /\bgesellschaft m\.?\s?b\.?\s?h\b\.?|\bm\.\s?b\.\s?h\b\.?|\b(gmbh\s*&\s*co\.?\s*kg(aa)?|gmbh|mbh|ag|se|kgaa|kg|ohg|gbr|ug|e\.?\s?v|e\.?\s?k|co)\b\.?|&|\(.*?\)|[.,]/gi

// Name without any legal form: "DP World Logistics Germany B. V. & Co. KG" → "DP World Logistics Germany"
export const coreName = (name: string) =>
  name.replace(new RegExp(FOREIGN_FORM.source, 'gi'), ' ').replace(GERMAN_LEGAL, ' ').replace(/\s+/g, ' ').trim() || name

export type GroupHint = { points: number; why: string } | null
export function groupHint(name: string): GroupHint {
  const foreign = FOREIGN_FORM.test(name)
  const country = COUNTRY_WORD.test(coreName(name))
  const group = GROUP_WORD.test(name)
  const kg = /&\s*co\.?\s*kg/i.test(name)
  if (foreign && country) return { points: -40, why: 'Auslands-Rechtsform + Landeszusatz → Tochter eines internationalen Konzerns' }
  if (country) return { points: -20, why: 'Landeszusatz im Namen („Germany“, „Deutschland“) → vermutlich Ländergesellschaft eines Konzerns' }
  if (foreign && !kg) return { points: -20, why: 'Ausländische Rechtsform → vermutlich internationaler Konzern' }
  if (group) return { points: -15, why: 'International/Global im Namen' }
  if (foreign) return { points: -10, why: 'Ausländische Rechtsform als Komplementär (kann auch deutscher Mittelstand sein)' }
  return null
}
