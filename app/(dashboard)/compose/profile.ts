'use server'
// Nachrichten → Schreiben: screenshot of a LinkedIn profile → name, role, company (AI vision),
// then find that person or company in Revenue OS (CRM contacts, CRM companies, Heiße Firmen).
import { createClient } from '@/lib/supabase/server'
import { getTeamContext } from '@/lib/team'
import { anthropicClient } from '@/lib/ai/client'
import { apiKey } from '@/lib/agents/firstMessage'

const PROJECT_ID = process.env.NEXT_PUBLIC_DEFAULT_PROJECT_ID!
const VISION_MODEL = process.env.PROFILE_MODEL || 'claude-haiku-5-5'

export type Profile = { name: string; role: string; company: string; headline: string; location: string; notes: string }
export type ProfileMatch =
  | { kind: 'person'; id: string; name: string; title: string | null; company: string | null }
  | { kind: 'hot'; id: string; name: string; hint: string | null }
  | { kind: 'company'; id: string; name: string }
  | { kind: 'employer'; id: string; name: string; hint: string | null } // id = employer_key in job_postings
export type ReadResult = { error: null; profile: Profile; match: ProfileMatch | null } | { error: string }

const SCHEMA = {
  type: 'object',
  properties: {
    found: { type: 'boolean' },
    name: { type: 'string' }, role: { type: 'string' }, company: { type: 'string' },
    headline: { type: 'string' }, location: { type: 'string' }, notes: { type: 'string' },
  },
  required: ['found', 'name', 'role', 'company', 'headline', 'location', 'notes'],
  additionalProperties: false,
}

const PROMPT = `Das Bild ist ein Screenshot, meist von einem LinkedIn-Profil (oder einer Nachricht, einem Post, einer Visitenkarte).
Lies die EINE Person heraus, um die es geht, und gib zurück:
- name: voller Name ohne Emojis, Pronomen oder Zusätze wie „(Sie/Ihr)“, akademische Titel (Dr., Prof.) behalten
- role: aktuelle Position, kurz (z. B. „Leitung Personal“, „Geschäftsführer“), aus Überschrift oder aktueller Erfahrung
- company: aktueller Arbeitgeber, so wie er dasteht (ohne „bei“/„at“)
- headline: die LinkedIn-Überschrift wörtlich, falls sichtbar
- location: Ort, falls sichtbar
- notes: höchstens 3 kurze, sachliche Stichpunkte, die für eine persönliche Nachricht taugen (z. B. Info-Text, aktuelle Aktivität, gemeinsame Kontakte, seit wann in der Rolle). Nur was wirklich zu sehen ist, nichts erfinden.
Felder, die nicht zu sehen sind, bleiben leer. Ist keine Person erkennbar, found = false.`

// "Muster GmbH & Co. KG" ≈ "Muster" – legal forms and punctuation don't count
const LEGAL = /\b(gmbh|mbh|ag|se|kg|kgaa|ug|ohg|gbr|e\.?\s?v|ltd|inc|llc|co|holding|group|gruppe|haftungsbeschränkt|und|&)\b/g
const normCompany = (x: unknown) => String(x || '').toLowerCase().replace(/[.,()|/\\-]/g, ' ').replace(LEGAL, ' ').replace(/[^a-z0-9äöüß ]/g, '').replace(/\s+/g, ' ').trim()
const sameCompany = (a: unknown, b: unknown) => {
  const x = normCompany(a), y = normCompany(b)
  if (!x || !y) return false
  if (x === y) return true
  // "HOLZ-HER" vs "HOLZ-HER Maschinenbau": the shorter one is the start of the longer one (min. 4 letters)
  const [s, l] = x.length <= y.length ? [x, y] : [y, x]
  return s.length >= 4 && (l.startsWith(s + ' ') || l.replace(/ /g, '').startsWith(s.replace(/ /g, '')))
}
const normName = (x: unknown) => String(x || '').toLowerCase().replace(/^(dr\.?|prof\.?)\s+/g, '').replace(/[^a-zäöüß ]/g, ' ').replace(/\s+/g, ' ').trim()

export async function readProfileShot(dataUrl: string): Promise<ReadResult> {
  try {
    const { me, denied } = await getTeamContext()
    if (!me || denied) return { error: 'Nicht angemeldet' }
    const m = /^data:(image\/(?:png|jpeg|webp|gif));base64,(.+)$/.exec(String(dataUrl || ''))
    if (!m) return { error: 'Bitte ein Bild (PNG/JPG) einfügen' }
    if (m[2].length > 4_500_000) return { error: 'Bild zu groß' }
    const key = apiKey()
    if (!key) return { error: 'KI ist noch nicht eingerichtet (API-Key fehlt).' }

    const res = await anthropicClient(key).messages.create({
      model: VISION_MODEL,
      max_tokens: 800,
      output_config: { format: { type: 'json_schema', schema: SCHEMA } },
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } },
        { type: 'text', text: PROMPT },
      ] }],
    } as any)
    const block = res.content.find((b: any) => b.type === 'text') as any
    const out = JSON.parse(block?.text || '{}')
    const t = (v: unknown, n: number) => String(v ?? '').trim().slice(0, n)
    const profile: Profile = { name: t(out.name, 120), role: t(out.role, 160), company: t(out.company, 160), headline: t(out.headline, 300), location: t(out.location, 120), notes: t(out.notes, 1200) }
    if (!out.found || (!profile.name && !profile.company)) return { error: 'Auf dem Bild war keine Person zu erkennen. Am besten den oberen Teil des LinkedIn-Profils screenshotten.' }
    return { error: null, profile, match: await findMatch(profile) }
  } catch (e: any) {
    return { error: e?.message || 'Screenshot konnte nicht gelesen werden' }
  }
}

// Person in the CRM (same name, ideally same company) → Heiße Firma ("Vernetzt" first) → company in the CRM
async function findMatch(p: Profile): Promise<ProfileMatch | null> {
  const supabase = createClient() as any
  const n = normName(p.name)
  const parts = n.split(' ').filter(w => w.length >= 2)
  const last = parts[parts.length - 1]
  const word = normCompany(p.company).split(' ').find(w => w.length >= 3) || ''
  const [people, hot, companies, posts] = await Promise.all([
    last ? supabase.from('people').select('id, full_name, job_title, companies(name)').eq('project_id', PROJECT_ID).ilike('full_name', `%${last}%`).limit(50) : { data: [] },
    word ? supabase.from('candidate_companies').select('id, name, status, reviewed_at, hiring').eq('project_id', PROJECT_ID).in('status', ['accepted', 'pending']).ilike('name', `%${word}%`).limit(80) : { data: [] },
    word ? supabase.from('companies').select('id, name').eq('project_id', PROJECT_ID).ilike('name', `%${word}%`).limit(50) : { data: [] },
    word ? supabase.from('job_postings').select('employer_key, employer_name').eq('project_id', PROJECT_ID).like('employer_key', `%${word}%`).limit(1000) : { data: [] },
  ])
  const byName = ((people.data || []) as any[]).filter(x => normName(x.full_name) === n || (parts.length >= 2 && normName(x.full_name).includes(parts[0]) && normName(x.full_name).endsWith(last)))
  const person = byName.find(x => sameCompany(x.companies?.name, p.company)) ?? (byName.length === 1 && !p.company ? byName[0] : null)
  if (person) return { kind: 'person', id: person.id, name: person.full_name, title: person.job_title, company: person.companies?.name ?? null }
  if (!p.company) return null
  const hits = ((hot.data || []) as any[]).filter(c => sameCompany(c.name, p.company))
    .sort((a, b) => (a.status === 'accepted' ? 0 : 1) - (b.status === 'accepted' ? 0 : 1))
  if (hits[0]) return { kind: 'hot', id: hits[0].id, name: hits[0].name, hint: hits[0].hiring?.pain?.label ?? null }
  const c = ((companies.data || []) as any[]).find(x => sameCompany(x.name, p.company))
  if (c) return { kind: 'company', id: c.id, name: c.name }
  // Job-postings database (all employers we ever saw hiring, most never made it to Heiße Firmen)
  const n2 = new Map<string, { name: string; count: number }>()
  for (const r of (posts.data || []) as any[]) if (r.employer_key && sameCompany(r.employer_name, p.company)) {
    const e = n2.get(r.employer_key) || { name: r.employer_name, count: 0 }
    e.count++; n2.set(r.employer_key, e)
  }
  const best = Array.from(n2.entries()).sort((a, b) => b[1].count - a[1].count)[0]
  return best ? { kind: 'employer', id: best[0], name: best[1].name, hint: `${best[1].count} Stellenanzeigen` } : null
}
