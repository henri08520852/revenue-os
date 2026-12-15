'use server'
import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { OSM_CATEGORIES, categoryLabel, type OsmCategory, type OsmFirm } from '@/lib/discovery/osm'
import { readCompany } from '@/lib/discovery/enrich'

const PROJECT_ID = process.env.NEXT_PUBLIC_DEFAULT_PROJECT_ID!

async function signedIn() {
  const { data: { user } } = await (createClient() as any).auth.getUser()
  return user
}

// One search = one region × one industry, fetched from OpenStreetMap in the browser (lib/discovery/osm.ts).
// New firms land as pending candidates (source_type 'osm'); firms seen before (also discarded or taken ones)
// are skipped via their OSM id.
export async function saveLocal(region: string, category: OsmCategory, term: string, areaLabel: string, firms: OsmFirm[]): Promise<{ error: string | null; added?: number }> {
  if (!(await signedIn())) return { error: 'Nicht angemeldet' }
  if (!region.trim() || !(category === 'frei' ? term.trim() : OSM_CATEGORIES[category]) || !Array.isArray(firms)) return { error: 'Region und Branche wählen' }
  try {
    const list = firms.filter(f => f && typeof f.osmId === 'string' && /^(node|way|relation)\/\d+$/.test(f.osmId) && typeof f.name === 'string').slice(0, 1000)
    const svc = createServiceClient() as any
    // Seen before (any status) → skip by OSM id
    const ids = list.map(f => f.osmId)
    const known = new Set<string>()
    for (let i = 0; i < ids.length; i += 150) {
      const { data } = await svc.from('candidate_companies').select('osmId:enrichment_data->osm->>id').eq('project_id', PROJECT_ID).eq('source_type', 'osm').in('enrichment_data->osm->>id', ids.slice(i, i + 150))
      for (const r of data || []) known.add(r.osmId)
    }
    // normalized_name = lower(trim(name)) is unique among pending rows: same name twice (branches, or the firm is
    // already in Heiße Firmen) → keep only the first one
    const norm = (n: string) => n.trim().toLowerCase()
    const names = Array.from(new Set(list.map(f => norm(f.name))))
    const taken = new Set<string>()
    for (let i = 0; i < names.length; i += 150) {
      const { data } = await svc.from('candidate_companies').select('normalized_name').eq('project_id', PROJECT_ID).eq('status', 'pending').in('normalized_name', names.slice(i, i + 150))
      for (const r of data || []) taken.add(r.normalized_name)
    }
    const fresh = list.filter(f => {
      if (known.has(f.osmId) || taken.has(norm(f.name))) return false
      taken.add(norm(f.name))
      return true
    })
    const label = `${categoryLabel(category, term)} · ${region.trim()}`
    const now = new Date().toISOString()
    const str = (v: unknown, n = 300) => (typeof v === 'string' && v ? v.slice(0, n) : null)
    const rows = fresh.map(f => ({
      project_id: PROJECT_ID, name: f.name.trim().slice(0, 200), source_type: 'osm', status: 'pending',
      signal_hint: category === 'alle' || category === 'frei' ? str(f.branch, 60) ?? 'Sonstige' : OSM_CATEGORIES[category].label, places_query: label, confidence: 50, evidence: [],
      enrichment_data: {
        osm: { id: f.osmId, category, term: category === 'frei' ? term.trim() : undefined, kind: str(f.kind, 60), operator: str(f.operator), lat: f.lat ?? null, lon: f.lon ?? null, region: region.trim(), area: str(areaLabel) },
        // Same shape as the website reading of Heiße Firmen, so "Als Lead übernehmen" fills the company the same way
        impressum: {
          website: str(f.website), domain: str(f.domain), managers: [], register: null, email: str(f.email, 120), phone: str(f.phone, 60), employees: null,
          address: f.address ? { street: str(f.address.street) ?? '', zip: str(f.address.zip, 10) ?? '', city: str(f.address.city, 80) ?? '', country: str(f.address.country, 4) } : null,
          checkedAt: now, note: 'OpenStreetMap',
        },
      },
    }))
    let added = 0
    for (let i = 0; i < rows.length; i += 200) {
      const batch = rows.slice(i, i + 200)
      const { error } = await svc.from('candidate_companies').insert(batch)
      if (!error) { added += batch.length; continue }
      if (error.code !== '23505') return { error: error.message }
      // A name clash the check above missed → one by one, skipping duplicates
      for (const row of batch) {
        const { error: e } = await svc.from('candidate_companies').insert(row)
        if (!e) added++
        else if (e.code !== '23505') return { error: e.message }
      }
    }
    revalidatePath('/lokal')
    return { error: null, added }
  } catch (e: any) {
    return { error: e?.message || 'Speichern fehlgeschlagen' }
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
