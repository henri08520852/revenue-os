// Employee count from Wikidata (free, no key): many larger German Mittelstand firms and groups have an entry with
// "Anzahl der Beschäftigten" (P1128). Only an entry whose name matches the company counts – no guessing.
// Result goes to enrichment_data.wikidata and feeds knownEmployees() (lib/discovery/icp.ts).

import { coreName, finalScore, wikidataTrusted } from './icp'

const API = 'https://www.wikidata.org/w/api.php'
// Wikimedia asks for a descriptive User-Agent with a contact URL; anonymous bursts get 429 → one request at a time
const UA = { 'User-Agent': 'RevenueOS/1.0 (https://revenue-os-chi.vercel.app; company size lookup)', Accept: 'application/json' }
export class RateLimited extends Error {}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))

export type WikidataSize = { id: string | null; label: string | null; employees: number | null; year: string | null; checkedAt: string }

const norm = (s: string) => coreName(s).toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/\b(germany|deutschland|austria|österreich|schweiz|switzerland|group|gruppe|holding|international)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()

const GENERIC = /^(anlagenbau|industries|industrie|technik|technology|technologies|service|services|solutions|systems|engineering|maschinenbau|werke?|ag|se|gmbh|und|co)$/

// "LEONHARD WEISS GmbH & Co. KG" ↔ "Leonhard Weiss": same words after legal form and country are gone
const sameName = (a: string, b: string) => {
  const x = norm(a), y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  // one name starts with the other and only generic words are left ("kremsmueller" ↔ "kremsmueller anlagenbau",
  // but not "mueller" ↔ "mueller die lila logistik service")
  const [s, l] = x.length <= y.length ? [x, y] : [y, x]
  if (s.length < 6 || !l.startsWith(s + ' ')) return false
  return l.slice(s.length).trim().split(' ').every(w => GENERIC.test(w))
}

async function get(params: Record<string, string>, api = API) {
  const q = new URLSearchParams({ format: 'json', maxlag: '5', ...params })
  const res = await fetch(`${api}?${q}`, { headers: UA, signal: AbortSignal.timeout(6_000) })
  if (res.status === 429) throw new RateLimited('Wikidata 429')
  if (!res.ok) throw new Error(`Wikidata ${res.status}`)
  await sleep(150)
  return res.json()
}

// Many firms have a German Wikipedia article with "Mitarbeiterzahl" in the infobox but no P1128 on Wikidata
async function wikipediaEmployees(title: string): Promise<{ n: number; year: string | null } | null> {
  const r = await get({ action: 'parse', page: title, prop: 'wikitext', section: '0', redirects: '1' }, 'https://de.wikipedia.org/w/api.php')
  const text: string = r?.parse?.wikitext?.['*'] ?? ''
  const m = text.match(/\|\s*Mitarbeiterzahl\s*=\s*([^\n|]*)/i)
  if (!m) return null
  const raw = m[1].replace(/<ref[\s\S]*?(<\/ref>|\/>)/gi, ' ').replace(/\{\{[^}]*\}\}/g, ' ')
  const num = raw.match(/(?:über|ca\.?|rund|etwa|mehr als|>)?\s*(\d{1,3}(?:[.\s]\d{3})+|\d+)/i)
  if (!num) return null
  const n = Number(num[1].replace(/[.\s]/g, ''))
  const year = (raw.match(/\b(19|20)\d{2}\b/) || [])[0] ?? null
  return n > 0 && n < 5_000_000 ? { n, year } : null
}

// Latest value of P1128 (by the "point in time" qualifier P585, else the preferred/first one)
function employeesOf(entity: any): { n: number; year: string | null } | null {
  const claims: any[] = entity?.claims?.P1128 || []
  const values = claims.filter(c => c.rank !== 'deprecated' && c.mainsnak?.datavalue?.value?.amount).map(c => ({
    n: Math.round(Math.abs(Number(c.mainsnak.datavalue.value.amount))),
    time: (c.qualifiers?.P585?.[0]?.datavalue?.value?.time as string | undefined) ?? '',
    preferred: c.rank === 'preferred',
  })).filter(v => v.n > 0)
  if (!values.length) return null
  values.sort((a, b) => Number(b.preferred) - Number(a.preferred) || b.time.localeCompare(a.time))
  return { n: values[0].n, year: values[0].time ? values[0].time.slice(1, 5) : null }
}

export async function wikidataSize(name: string): Promise<WikidataSize> {
  const checkedAt = new Date().toISOString()
  const search = coreName(name)
  const match = (r: any) => (r?.search || []).filter((h: any) => sameName(name, h.label || '') || (h.aliases || []).some((a: string) => sameName(name, a)))
  let hits = match(await get({ action: 'wbsearchentities', search, language: 'de', uselang: 'de', type: 'item', limit: '5' }))
  if (!hits.length) return { id: null, label: null, employees: null, year: null, checkedAt }
  const ids = hits.map((h: any) => h.id).slice(0, 3)
  const ents = await get({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels|sitelinks', languages: 'de|en', sitefilter: 'dewiki' })
  for (const id of ids) {
    const e = ents?.entities?.[id]
    const emp = employeesOf(e)
    if (emp) return { id, label: e?.labels?.de?.value ?? e?.labels?.en?.value ?? null, employees: emp.n, year: emp.year, checkedAt }
  }
  for (const id of ids) {
    const e = ents?.entities?.[id], title = e?.sitelinks?.dewiki?.title
    if (!title) continue
    const emp = await wikipediaEmployees(title).catch(err => { if (err instanceof RateLimited) throw err; return null })
    if (emp) return { id, label: title, employees: emp.n, year: emp.year, checkedAt }
  }
  return { id: ids[0], label: hits[0].label ?? null, employees: null, year: null, checkedAt }
}

// Open candidates without a known size, best score first, within a time budget
export async function wikidataSizes(svc: any, projectId: string, opts: { budgetMs: number; ids?: string[] }) {
  const started = Date.now()
  let q = svc.from('candidate_companies').select('id, name, hiring, enrichment_data').eq('project_id', projectId).eq('source_type', 'hiring')
  q = opts.ids ? q.in('id', opts.ids) : q.eq('status', 'pending').order('score', { ascending: false, nullsFirst: false }).limit(300)
  const { data } = await q
  // Not checked yet, or an old loose match (no v) whose name does not fit → check again
  const queue = (data || []).filter((c: any) => {
    const w = c.enrichment_data?.wikidata
    return !c.enrichment_data?.northdata?.employees && (!w || (!w.v && w.employees && !wikidataTrusted(w, c.name)))
  })
  let checked = 0, found = 0, limited = false
  for (const c of queue) {
    if (Date.now() - started > opts.budgetMs - 7_000) break
    let wikidata: WikidataSize
    try { wikidata = await wikidataSize(c.name) } catch (e: any) {
      if (e instanceof RateLimited) { limited = true; break } // try again on the next run
      console.error('wikidata', c.name, e?.message); continue
    }
    checked++
    if (wikidata.employees) found++
    const enrichment_data = { ...(c.enrichment_data || {}), wikidata: { ...wikidata, v: 2 } }
    const base = c.hiring?.baseScore
    const score = base != null ? finalScore(base, enrichment_data, c.hiring?.learned?.delta ?? 0, c.name) : null
    await svc.from('candidate_companies').update({ enrichment_data, ...(score != null ? { score, confidence: score } : {}) }).eq('id', c.id)
  }
  return { wikidataChecked: checked, wikidataFound: found, wikidataLimited: limited }
}
