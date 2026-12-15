// "Lokale Firmen": local businesses from OpenStreetMap (ODbL, free) for a region + industry.
// Reaches firms that are not on LinkedIn and barely online (Handwerk, Praxen, Autohäuser …).
// Region → OSM area via Nominatim, businesses via Overpass. Both are public services with fair-use rules:
// one search per click, no bulk crawling. Runs in the browser (both allow CORS), so a big city can take
// longer than the 60 s server limit; the results are then saved with a server action.

const UA: Record<string, string> = typeof window === 'undefined' ? { 'User-Agent': 'RevenueOS-LocalFirms/1.0 (internal CRM)', 'Accept-Language': 'de' } : { 'Accept-Language': 'de' }

export const OSM_CATEGORIES = {
  handwerk: { label: 'Handwerk', q: ['nwr["craft"]["name"]'] },
  industrie: { label: 'Industrie & Produktion', q: ['nwr["industrial"]["name"]', 'nwr["man_made"="works"]["name"]'] },
  dienstleister: { label: 'Büros & Dienstleister', q: ['nwr["office"~"^(company|it|consulting|estate_agent|insurance|lawyer|tax_advisor|accountant|architect|engineer|advertising_agency|financial|property_management|construction_company)$"]["name"]'] },
  gesundheit: { label: 'Gesundheit & Pflege', q: ['nwr["amenity"~"^(doctors|dentist|clinic|nursing_home|pharmacy)$"]["name"]', 'nwr["healthcare"]["name"]', 'nwr["social_facility"]["name"]'] },
  logistik: { label: 'Logistik & Großhandel', q: ['nwr["office"~"^(logistics|moving_company)$"]["name"]', 'nwr["industrial"~"^(logistics|warehouse)$"]["name"]', 'nwr["shop"="wholesale"]["name"]'] },
  kfz: { label: 'Autohäuser & Werkstätten', q: ['nwr["shop"~"^(car|car_repair|car_parts|tyres|motorcycle|truck)$"]["name"]'] },
  hotel: { label: 'Hotels', q: ['nwr["tourism"~"^(hotel|guest_house)$"]["name"]'] },
  handel: { label: 'Einzelhandel', q: ['nwr["shop"]["name"]["shop"!~"^(car|car_repair|car_parts|tyres|motorcycle|truck|wholesale|kiosk|vacant)$"]'] },
} as const
export type OsmCategory = keyof typeof OSM_CATEGORIES

export type OsmFirm = {
  osmId: string; name: string; category: OsmCategory; kind: string | null
  website: string | null; domain: string | null; email: string | null; phone: string | null
  address: { street: string; zip: string; city: string; country: string | null } | null
  operator: string | null; lat: number | null; lon: number | null
}

export type OsmArea = { areaId: number; label: string }

// Region name ("Bielefeld", "Kreis Gütersloh", "Graz") → OSM area in DACH
export async function findArea(region: string): Promise<OsmArea | null> {
  const q = new URLSearchParams({ q: region, format: 'jsonv2', countrycodes: 'de,at,ch', limit: '5' })
  const res = await fetch(`https://nominatim.openstreetmap.org/search?${q}`, { headers: UA, signal: AbortSignal.timeout(8_000) })
  if (!res.ok) throw new Error(`Nominatim ${res.status}`)
  const list: any[] = await res.json()
  // Administrative boundaries only (a city or district), not a street or shop of that name
  const hit = list.find(r => r.osm_type === 'relation' && (r.category === 'boundary' || r.type === 'administrative'))
    ?? list.find(r => r.osm_type === 'relation')
  return hit ? { areaId: 3_600_000_000 + Number(hit.osm_id), label: hit.display_name as string } : null
}

const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, '') } catch { return null } }
const cleanUrl = (u?: string) => {
  if (!u) return null
  const s = u.split(';')[0].trim()
  return /^https?:\/\//i.test(s) ? s : `https://${s}`
}

export async function searchOsm(areaId: number, category: OsmCategory, max = 600): Promise<OsmFirm[]> {
  const parts = OSM_CATEGORIES[category].q.map(s => `${s}(area.a);`).join('')
  const query = `[out:json][timeout:90];area(id:${areaId})->.a;(${parts});out tags center ${max};`
  // Public Overpass servers are sometimes busy → second server as fallback
  let data: any = null, lastError = ''
  for (const server of ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']) {
    try {
      const res = await fetch(server, {
        method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(100_000),
      })
      const text = await res.text()
      try { data = JSON.parse(text) } catch { data = null }
      if (res.ok && data?.elements) break
      // Overpass answers errors as HTML/text, sometimes with status 200
      lastError = `${new URL(server).hostname} ${res.status}${(text.match(/runtime error[^<\n]*/i) || [''])[0].slice(0, 120)}`
      data = null
    } catch (e: any) { lastError = `${new URL(server).hostname} ${e?.name === 'TimeoutError' ? 'Zeitüberschreitung' : e?.message}` }
  }
  if (!data) throw new Error(`OpenStreetMap ist gerade ausgelastet (${lastError}) – bitte gleich noch einmal oder kleinere Region`)
  const out: OsmFirm[] = []
  for (const e of data.elements || []) {
    const t = e.tags || {}
    // Branches of big chains (Aldi, Sixt, Fielmann …) carry a brand – not who we are looking for
    if (!t.name || t['brand:wikidata']) continue
    const website = cleanUrl(t.website || t['contact:website'] || t.url)
    const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ')
    out.push({
      osmId: `${e.type}/${e.id}`, name: t.name, category,
      kind: t.craft || t.office || t.healthcare || t.amenity || t.industrial || t.shop || t.tourism || t.social_facility || null,
      website, domain: website ? hostOf(website) : null,
      email: (t.email || t['contact:email'] || '').split(';')[0].trim().toLowerCase() || null,
      phone: (t.phone || t['contact:phone'] || t['contact:mobile'] || '').split(';')[0].trim() || null,
      address: t['addr:city'] || t['addr:postcode'] ? { street, zip: t['addr:postcode'] || '', city: t['addr:city'] || '', country: t['addr:country'] || null } : null,
      operator: t.operator || null,
      lat: e.lat ?? e.center?.lat ?? null, lon: e.lon ?? e.center?.lon ?? null,
    })
  }
  return out
}
