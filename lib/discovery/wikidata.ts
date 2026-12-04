// Employee count from Wikidata (free, no key): many larger German Mittelstand firms and groups have an entry with
// "Anzahl der Beschäftigten" (P1128). Only an entry whose name matches the company counts – no guessing.
// Result goes to enrichment_data.wikidata and feeds knownEmployees() (lib/discovery/icp.ts).

import { coreName, finalScore } from './icp'

const API = 'https://www.wikidata.org/w/api.php'
const UA = { 'User-Agent': 'RevenueOS/1.0 (internal CRM; company size lookup)', Accept: 'application/json' }

export type WikidataSize = { id: string | null; label: string | null; employees: number | null; year: string | null; checkedAt: string }

const norm = (s: string) => coreName(s).toLowerCase()
  .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
  .replace(/\b(germany|deutschland|austria|österreich|schweiz|switzerland|group|gruppe|holding|international)\b/g, ' ')
  .replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()

// "LEONHARD WEISS GmbH & Co. KG" ↔ "Leonhard Weiss": same words after legal form and country are gone
const sameName = (a: string, b: string) => {
  const x = norm(a), y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  // one name starts with the other and the shorter one is specific enough ("kremsmueller" ↔ "kremsmueller anlagenbau")
  const [s, l] = x.length <= y.length ? [x, y] : [y, x]
  return s.length >= 6 && (l.startsWith(s + ' ') || l === s)
}

async function get(params: Record<string, string>) {
  const q = new URLSearchParams({ format: 'json', ...params })
  const res = await fetch(`${API}?${q}`, { headers: UA, signal: AbortSignal.timeout(6_000) })
  if (!res.ok) throw new Error(`Wikidata ${res.status}`)
  return res.json()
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
  // "Kremsmüller Anlagenbau" is listed as "Kremsmüller": try the first word when it is distinctive
  const first = search.split(/\s+/)[0] || ''
  if (!hits.length && first.length >= 6 && first !== search) hits = match(await get({ action: 'wbsearchentities', search: first, language: 'de', uselang: 'de', type: 'item', limit: '5' }))
  if (!hits.length) return { id: null, label: null, employees: null, year: null, checkedAt }
  const ids = hits.map((h: any) => h.id).slice(0, 3)
  const ents = await get({ action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels', languages: 'de|en' })
  for (const id of ids) {
    const e = ents?.entities?.[id]
    const emp = employeesOf(e)
    if (emp) return { id, label: e?.labels?.de?.value ?? e?.labels?.en?.value ?? null, employees: emp.n, year: emp.year, checkedAt }
  }
  return { id: ids[0], label: hits[0].label ?? null, employees: null, year: null, checkedAt }
}

// Open candidates without a known size, best score first, within a time budget
export async function wikidataSizes(svc: any, projectId: string, opts: { budgetMs: number; ids?: string[] }) {
  const started = Date.now()
  let q = svc.from('candidate_companies').select('id, name, hiring, enrichment_data').eq('project_id', projectId).eq('source_type', 'hiring')
  q = opts.ids ? q.in('id', opts.ids) : q.eq('status', 'pending').is('enrichment_data->wikidata', null).order('score', { ascending: false, nullsFirst: false }).limit(60)
  const { data } = await q
  const queue = (data || []).filter((c: any) => !c.enrichment_data?.wikidata && !c.enrichment_data?.northdata?.employees)
  let checked = 0, found = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (queue.length && Date.now() - started < opts.budgetMs - 7_000) {
      const c = queue.shift()
      let wikidata: WikidataSize
      try { wikidata = await wikidataSize(c.name) } catch (e: any) { console.error('wikidata', c.name, e?.message); continue }
      checked++
      if (wikidata.employees) found++
      const enrichment_data = { ...(c.enrichment_data || {}), wikidata }
      const base = c.hiring?.baseScore
      const score = base != null ? finalScore(base, enrichment_data, c.hiring?.learned?.delta ?? 0) : null
      await svc.from('candidate_companies').update({ enrichment_data, ...(score != null ? { score, confidence: score } : {}) }).eq('id', c.id)
    }
  }))
  return { wikidataChecked: checked, wikidataFound: found }
}
