'use server'
import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { findArea, searchOsm, OSM_CATEGORIES, type OsmCategory } from '@/lib/discovery/osm'
import { readCompany } from '@/lib/discovery/enrich'

const PROJECT_ID = process.env.NEXT_PUBLIC_DEFAULT_PROJECT_ID!

async function signedIn() {
  const { data: { user } } = await (createClient() as any).auth.getUser()
  return user
}

// One search = one region × one industry. New firms land as pending candidates (source_type 'osm');
// firms seen before (also discarded or taken ones) are skipped via their OSM id.
export async function searchLocal(region: string, category: OsmCategory): Promise<{ error: string | null; found?: number; added?: number; area?: string }> {
  if (!(await signedIn())) return { error: 'Nicht angemeldet' }
  if (!region.trim() || !OSM_CATEGORIES[category]) return { error: 'Region und Branche wählen' }
  try {
    const area = await findArea(region.trim())
    if (!area) return { error: `„${region}“ nicht gefunden – Stadt oder Landkreis eingeben, z. B. „Bielefeld“ oder „Kreis Gütersloh“` }
    const firms = await searchOsm(area.areaId, category)
    const svc = createServiceClient() as any
    const keys = firms.map(f => `osm:${f.osmId}`)
    const known = new Set<string>()
    for (let i = 0; i < keys.length; i += 200) {
      const { data } = await svc.from('candidate_companies').select('normalized_name').eq('project_id', PROJECT_ID).in('normalized_name', keys.slice(i, i + 200))
      for (const r of data || []) known.add(r.normalized_name)
    }
    const label = `${OSM_CATEGORIES[category].label} · ${region.trim()}`
    const now = new Date().toISOString()
    const rows = firms.filter(f => !known.has(`osm:${f.osmId}`)).map(f => ({
      project_id: PROJECT_ID, name: f.name, normalized_name: `osm:${f.osmId}`, source_type: 'osm', status: 'pending',
      signal_hint: OSM_CATEGORIES[category].label, places_query: label, confidence: 50, evidence: [],
      enrichment_data: {
        osm: { id: f.osmId, category, kind: f.kind, operator: f.operator, lat: f.lat, lon: f.lon, region: region.trim(), area: area.label },
        // Same shape as the website reading of Heiße Firmen, so "Als Lead übernehmen" fills the company the same way
        impressum: { website: f.website, domain: f.domain, managers: [], register: null, email: f.email, phone: f.phone, employees: null, address: f.address, checkedAt: now, note: 'OpenStreetMap' },
      },
    }))
    for (let i = 0; i < rows.length; i += 200) {
      const { error } = await svc.from('candidate_companies').insert(rows.slice(i, i + 200))
      if (error) return { error: error.message }
    }
    revalidatePath('/lokal')
    return { error: null, found: firms.length, added: rows.length, area: area.label }
  } catch (e: any) {
    return { error: e?.message || 'Fehler bei OpenStreetMap' }
  }
}

// Read the firm's own website (Impressum): adds e-mail, phone, managing directors, size where OSM has none
export async function readWebsites(ids: string[]): Promise<{ error: string | null; read?: number; emails?: number }> {
  if (!(await signedIn())) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  const { data } = await svc.from('candidate_companies').select('id, name, enrichment_data').eq('project_id', PROJECT_ID).in('id', ids.slice(0, 24))
  const queue = (data || []).filter((c: any) => c.enrichment_data?.impressum?.website)
  const deadline = Date.now() + 45_000
  let read = 0, emails = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length && Date.now() < deadline - 12_000) {
      const c = queue.shift()
      const old = c.enrichment_data.impressum
      const info = await Promise.race([
        readCompany(c.name, old.address?.country ?? 'DE', null, old.website),
        new Promise<null>(r => setTimeout(() => r(null), 15_000)),
      ]).catch(() => null)
      const impressum = info
        ? { ...info, email: old.email || info.email, phone: old.phone || info.phone, address: old.address || info.address || null, note: info.note ?? 'OpenStreetMap + Website' }
        : { ...old, note: 'Website nicht erreichbar' }
      if (impressum.email && !old.email) emails++
      await svc.from('candidate_companies').update({ enrichment_data: { ...c.enrichment_data, impressum, websiteRead: new Date().toISOString() } }).eq('id', c.id)
      read++
    }
  }))
  revalidatePath('/lokal')
  return { error: null, read, emails }
}
