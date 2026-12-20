// Learning from decisions on "Heiße Firmen": every Verwerfen / Vernetzt / Als Lead übernehmen is stored
// with the candidate's features (candidate_feedback). Features that mostly got rejected pull similar candidates
// down, features that got taken push them up. Simple smoothed per-feature statistics – transparent, no black box,
// and with only a few decisions the effect stays small.

import { coreName, finalScore, groupHint, knownEmployees, type SizeKey } from './icp'

// rejected = Verwerfen (no fit), contacted = Vernetzt (LinkedIn request sent: interesting company), lead = rare top chance to stay on.
// "contacted" is stored as 'company' in candidate_feedback (check constraint of migration 033).
export type Decision = 'rejected' | 'contacted' | 'lead'
type Stored = 'rejected' | 'company' | 'lead'
const toStored = (d: Decision): Stored => d === 'contacted' ? 'company' : d
export type Learned = { delta: number; why: string[]; n: number }
type Weight = { w: number; pos: number; neg: number }
export type Model = { n: number; weights: Map<string, Weight> }

const sizeKey = (n: number): SizeKey => n < 50 ? 'small' : n < 250 ? 'mid' : n < 1000 ? 'large' : 'enterprise'

// First two words of the name without legal form: "DP World Logistics Germany B.V. & Co. KG" → "dp world"
export const brandOf = (name: string) => coreName(name).toLowerCase().replace(/[^a-z0-9äöüß ]+/g, ' ').trim().split(/\s+/).slice(0, 2).join(' ')

export function features(c: { name: string; hiring?: any; enrichment_data?: any }): string[] {
  const h = c.hiring || {}
  const f: string[] = []
  const g = groupHint(c.name)
  f.push(g ? `form:${g.points <= -20 ? 'group' : 'foreign'}` : /\b(ag|se|kgaa)\b/i.test(c.name) ? 'form:ag' : 'form:sme')
  f.push(`industry:${h.industry?.key ?? 'none'}`)
  const n = knownEmployees(c.enrichment_data, c.name)
  f.push(`size:${n != null ? sizeKey(n) : c.enrichment_data?.sizeManual ?? 'unknown'}`)
  const open = Number(h.open) || 0
  if (open) f.push(`open:${open < 8 ? '4-7' : open < 16 ? '8-15' : '16+'}`)
  f.push(`hr:${h.hrRoles?.length ? 'yes' : 'no'}`)
  if (open) f.push(`volume:${(h.volumeRoles || 0) / open >= 0.5 ? 'high' : 'low'}`)
  if (h.officeShare != null) f.push(`office:${h.officeShare >= 60 ? 'high' : h.officeShare <= 25 ? 'low' : 'mid'}`)
  f.push(`ats:${h.ats?.length ? 'yes' : 'no'}`)
  const country = h.countries?.[0]
  if (country && country !== 'DE') f.push(`country:${country}`)
  const brand = brandOf(c.name)
  if (brand) f.push(`brand:${brand}`)
  return f
}

const LABEL: Record<string, string> = {
  'form:group': 'Konzern-Tochter', 'form:foreign': 'Auslands-Rechtsform', 'form:ag': 'AG/SE', 'form:sme': 'Mittelstand-Rechtsform',
  'size:small': '1–49 MA', 'size:mid': '50–249 MA', 'size:large': '250–999 MA', 'size:enterprise': '1000+ MA', 'size:unknown': 'Größe unbekannt',
  'hr:yes': 'baut Recruiting auf', 'hr:no': 'keine HR-Stelle', 'volume:high': 'viele Volumen-Rollen', 'volume:low': 'wenig Volumen-Rollen',
  'office:high': 'hoher Office-Anteil', 'office:mid': 'mittlerer Office-Anteil', 'office:low': 'niedriger Office-Anteil',
  'ats:yes': 'hat ATS', 'ats:no': 'kein ATS', 'open:4-7': '3–7 Stellen', 'open:8-15': '8–15 Stellen', 'open:16+': '16+ Stellen',
}
export const featureLabel = (f: string, industryLabel?: string) =>
  LABEL[f] ?? (f.startsWith('brand:') ? `Marke „${f.slice(6)}“` : f === 'industry:none' ? 'keine Branche erkannt' : f.startsWith('industry:') ? (industryLabel || f.slice(9)) : f.startsWith('country:') ? f.slice(8) : f)

const VALUE: Record<Stored, number> = { rejected: 0, company: 1, lead: 2 } // company = angeschrieben; a lead is the rare, strongest "yes"
const MAX_PER_FEATURE = 12
const MAX_TOTAL = 25

export function buildModel(rows: { features: string[]; decision: Stored }[]): Model {
  let pos = 0, neg = 0
  const counts = new Map<string, { pos: number; neg: number }>()
  for (const r of rows) {
    const p = VALUE[r.decision], q = r.decision === 'rejected' ? 1 : 0
    pos += p; neg += q
    for (const f of r.features || []) {
      const c = counts.get(f) ?? { pos: 0, neg: 0 }
      c.pos += p; c.neg += q
      counts.set(f, c)
    }
  }
  const p0 = (pos + 1) / (pos + neg + 2) // overall "take" rate
  const weights = new Map<string, Weight>()
  for (const [f, c] of Array.from(counts.entries())) {
    const n = c.pos + c.neg
    let w: number
    if (f.startsWith('brand:')) {
      // The same brand under another legal entity ("DP World Germany GmbH" after "DP World Logistics … KG"): rejected → far back
      w = c.neg && !c.pos ? -15 : c.pos && !c.neg ? 5 : 0
    } else {
      const p = (c.pos + 2 * p0) / (n + 2) // smoothed towards the overall rate
      w = Math.max(-MAX_PER_FEATURE, Math.min(MAX_PER_FEATURE, (p - p0) * 50 * (n / (n + 3))))
    }
    if (Math.abs(w) >= 0.5) weights.set(f, { w, pos: c.pos, neg: c.neg })
  }
  return { n: rows.length, weights }
}

export function applyModel(model: Model | null, c: { name: string; hiring?: any; enrichment_data?: any }): Learned | null {
  if (!model?.n) return null
  const parts = features(c).map(f => ({ f, w: model.weights.get(f)?.w ?? 0 })).filter(x => x.w)
  const delta = Math.round(Math.max(-MAX_TOTAL, Math.min(MAX_TOTAL, parts.reduce((s, x) => s + x.w, 0))))
  const why = parts.sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).filter(x => Math.abs(x.w) >= 2).slice(0, 3)
    .map(x => `${featureLabel(x.f, c.hiring?.industry?.label)} ${x.w > 0 ? '+' : '−'}${Math.abs(Math.round(x.w))}`)
  return { delta, why, n: model.n }
}

export async function loadModel(svc: any, projectId: string): Promise<Model | null> {
  const { data } = await svc.from('candidate_feedback').select('features, decision').eq('project_id', projectId).limit(5000)
  return data?.length ? buildModel(data) : null
}

// After a decision: new learned points + score for every open candidate, written in one database call
export async function relearnPending(svc: any, projectId: string) {
  const model = await loadModel(svc, projectId)
  const { data } = await svc.from('candidate_companies').select('id, name, score, hiring, enrichment_data')
    .eq('project_id', projectId).eq('source_type', 'hiring').eq('status', 'pending').limit(5000)
  const ids: string[] = [], scores: number[] = [], learned: (Learned | null)[] = []
  for (const c of data || []) {
    const base = c.hiring?.baseScore
    if (base == null) continue
    const l = applyModel(model, c)
    const score = finalScore(base, c.enrichment_data, l?.delta ?? 0, c.name)
    if (score === c.score && (l?.delta ?? 0) === (c.hiring?.learned?.delta ?? 0) && JSON.stringify(l?.why ?? []) === JSON.stringify(c.hiring?.learned?.why ?? [])) continue
    ids.push(c.id); scores.push(score); learned.push(l)
  }
  for (let i = 0; i < ids.length; i += 500) {
    const { error } = await svc.rpc('apply_candidate_learning', { p_ids: ids.slice(i, i + 500), p_scores: scores.slice(i, i + 500), p_learned: learned.slice(i, i + 500) })
    if (error) throw new Error(error.message)
  }
  return { updated: ids.length, decisions: model?.n ?? 0 }
}

// Stores one decision with the candidate's features at that moment (one row per candidate – a later decision replaces it)
export async function recordDecision(svc: any, projectId: string, c: { id: string; name: string; score?: number | null; hiring?: any; enrichment_data?: any }, decision: Decision, by: string | null) {
  const { error } = await svc.from('candidate_feedback').upsert({
    project_id: projectId, candidate_id: c.id, name: c.name, decision: toStored(decision), features: features(c), score_at: c.score ?? null, decided_by: by, created_at: new Date().toISOString(),
  }, { onConflict: 'candidate_id' })
  return error?.message ?? null
}
