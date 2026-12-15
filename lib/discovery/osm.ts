// "Lokale Firmen": local businesses from OpenStreetMap (ODbL, free) for a region + industry.
// Reaches firms that are not on LinkedIn and barely online (Handwerk, Praxen, Autohäuser …).
// Region → OSM area via Nominatim, businesses via Overpass. Both are public services with fair-use rules:
// one search per click, no bulk crawling. Runs in the browser (both allow CORS), so a big city can take
// longer than the 60 s server limit; the results are then saved with a server action.

const UA: Record<string, string> = typeof window === 'undefined' ? { 'User-Agent': 'RevenueOS-LocalFirms/1.0 (internal CRM)', 'Accept-Language': 'de' } : { 'Accept-Language': 'de' }

export const OSM_CATEGORIES = {
  handwerk: { label: 'Handwerk', q: ['nwr["craft"]["name"]'] },
  industrie: { label: 'Industrie & Produktion', q: ['nwr["industrial"]["name"]', 'nwr["man_made"="works"]["name"]'] },
  logistik: { label: 'Logistik & Großhandel', q: ['nwr["office"~"^(logistics|moving_company|courier)$"]["name"]', 'nwr["industrial"~"^(logistics|warehouse)$"]["name"]', 'nwr["shop"="wholesale"]["name"]'] },
  kfz: { label: 'Autohäuser & Werkstätten', q: ['nwr["shop"~"^(car|car_repair|car_parts|tyres|motorcycle|truck)$"]["name"]'] },
  bau: { label: 'Bau, Architektur & Immobilien', q: ['nwr["office"~"^(construction_company|architect|engineer|estate_agent|property_management|surveyor)$"]["name"]'] },
  kanzlei: { label: 'Kanzleien & Steuerberatung', q: ['nwr["office"~"^(lawyer|tax_advisor|accountant|notary)$"]["name"]'] },
  it: { label: 'IT, Beratung & Agenturen', q: ['nwr["office"~"^(it|consulting|advertising_agency|telecommunication|graphic_design|marketing|company)$"]["name"]'] },
  finanzen: { label: 'Versicherung & Finanzen', q: ['nwr["office"~"^(insurance|financial|financial_advisor)$"]["name"]'] },
  praxen: { label: 'Ärzte & Praxen', q: ['nwr["amenity"~"^(doctors|dentist|clinic|veterinary)$"]["name"]', 'nwr["healthcare"~"^(physiotherapist|psychotherapist|occupational_therapist|speech_therapist|alternative|doctor|dentist)$"]["name"]'] },
  pflege: { label: 'Pflege & Soziales', q: ['nwr["amenity"~"^(nursing_home|social_facility)$"]["name"]', 'nwr["social_facility"]["name"]', 'nwr["healthcare"="nursing"]["name"]'] },
  hotel: { label: 'Hotels', q: ['nwr["tourism"~"^(hotel|guest_house|hostel)$"]["name"]'] },
  gastro: { label: 'Gastronomie', q: ['nwr["amenity"~"^(restaurant|cafe|bar|biergarten|pub)$"]["name"]'] },
  beauty: { label: 'Friseur, Beauty & Fitness', q: ['nwr["shop"~"^(hairdresser|beauty|cosmetics|massage)$"]["name"]', 'nwr["leisure"="fitness_centre"]["name"]'] },
  handel: { label: 'Einzelhandel', q: ['nwr["shop"]["name"]["shop"!~"^(car|car_repair|car_parts|tyres|motorcycle|truck|wholesale|kiosk|vacant|hairdresser|beauty|cosmetics|massage)$"]'] },
  alle: { label: 'Alle Branchen', q: ['nwr["craft"]["name"]', 'nwr["office"]["name"]["office"!~"^(government|association|religion|political_party|ngo|diplomatic|educational_institution|quango)$"]', 'nwr["industrial"]["name"]', 'nwr["shop"]["name"]', 'nwr["amenity"~"^(doctors|dentist|clinic|nursing_home|restaurant|cafe)$"]["name"]', 'nwr["healthcare"]["name"]', 'nwr["tourism"~"^(hotel|guest_house)$"]["name"]'] },
} as const
export type OsmCategory = keyof typeof OSM_CATEGORIES | 'frei'

// Free text ("Bäckerei", "Zahntechnik", "Tischler"): name or type of business contains the word
export function freeQuery(term: string): string[] {
  const t = term.trim().replace(/[\\"^$.*+?()[\]{}|]/g, '').slice(0, 40)
  if (!t) return []
  return ['name', 'craft', 'shop', 'office', 'amenity', 'healthcare', 'industrial'].map(k => `nwr["${k}"~"${t}",i]${k === 'name' ? '' : '["name"]'}`)
}
export const categoryLabel = (c: OsmCategory, term = '') => c === 'frei' ? `„${term.trim()}“` : OSM_CATEGORIES[c].label

export type OsmFirm = {
  osmId: string; name: string; category: OsmCategory; branch: string; kind: string | null
  website: string | null; domain: string | null; email: string | null; phone: string | null
  address: { street: string; zip: string; city: string; country: string | null } | null
  operator: string | null; lat: number | null; lon: number | null
}

// Industry label for one firm from its tags (used for "Alle Branchen" and free-text searches)
function branchOf(t: Record<string, string>): string {
  const has = (k: string, re?: RegExp) => !!t[k] && (!re || re.test(t[k]))
  const C = OSM_CATEGORIES
  if (has('craft')) return C.handwerk.label
  if (has('industrial', /logistics|warehouse/) || has('office', /^(logistics|moving_company|courier)$/) || has('shop', /^wholesale$/)) return C.logistik.label
  if (has('industrial') || has('man_made', /^works$/)) return C.industrie.label
  if (has('shop', /^(car|car_repair|car_parts|tyres|motorcycle|truck)$/)) return C.kfz.label
  if (has('office', /^(construction_company|architect|engineer|estate_agent|property_management|surveyor)$/)) return C.bau.label
  if (has('office', /^(lawyer|tax_advisor|accountant|notary)$/)) return C.kanzlei.label
  if (has('office', /^(insurance|financial|financial_advisor)$/)) return C.finanzen.label
  if (has('amenity', /^(nursing_home|social_facility)$/) || has('social_facility') || has('healthcare', /^nursing$/)) return C.pflege.label
  if (has('amenity', /^(doctors|dentist|clinic|veterinary)$/) || has('healthcare')) return C.praxen.label
  if (has('tourism', /^(hotel|guest_house|hostel)$/)) return C.hotel.label
  if (has('amenity', /^(restaurant|cafe|bar|biergarten|pub|fast_food)$/)) return C.gastro.label
  if (has('shop', /^(hairdresser|beauty|cosmetics|massage)$/) || has('leisure', /^fitness_centre$/)) return C.beauty.label
  if (has('office')) return C.it.label
  if (has('shop')) return C.handel.label
  return 'Sonstige'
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

export async function searchOsm(areaId: number, category: OsmCategory, term = '', max = 1000): Promise<OsmFirm[]> {
  const sel = category === 'frei' ? freeQuery(term) : OSM_CATEGORIES[category].q
  if (!sel.length) throw new Error('Suchbegriff eingeben')
  const parts = sel.map(s => `${s}(area.a);`).join('')
  // Small declared budget (25 s, 64 MB): under load the Overpass dispatcher only admits queries that ask for
  // little; the default 512 MB / 90 s gets "504 … request_read_and_idx::timeout"
  const query = `[out:json][timeout:25][maxsize:67108864];area(id:${areaId})->.a;(${parts});out tags center ${max};`
  let data: any = null
  const errors: string[] = []
  const servers = ['https://maps.mail.ru/osm/tools/overpass/api/interpreter', 'https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter']
  // Busy servers free up within seconds → a few rounds over both servers with a short pause
  for (let round = 0; round < 3 && !data; round++) {
    if (round) await new Promise(r => setTimeout(r, 4_000 * round))
    for (const server of servers) {
      const host = new URL(server).hostname
      try {
        const res = await fetch(server, {
          method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ data: query }), signal: AbortSignal.timeout(40_000),
        })
        const text = await res.text()
        try { data = JSON.parse(text) } catch { data = null }
        if (res.ok && data?.elements) break
        data = null
        // Overpass answers errors as HTML/text, sometimes with status 200
        const why = /timeout|too busy|rate_limited/i.test(text) || res.status === 504 || res.status === 429 ? 'ausgelastet' : (text.match(/runtime error[^<\n]*/i) || [''])[0].slice(0, 100)
        errors.push(`${host} ${res.status} ${why}`.trim())
      } catch (e: any) { errors.push(`${host} ${e?.name === 'TimeoutError' ? 'Zeitüberschreitung' : 'nicht erreichbar'}`) }
    }
  }
  if (!data) throw new Error(`OpenStreetMap ist gerade ausgelastet (${Array.from(new Set(errors)).join(' · ')}) – bitte in ein, zwei Minuten noch einmal oder eine engere Branche wählen`)
  const out: OsmFirm[] = []
  for (const e of data.elements || []) {
    const t = e.tags || {}
    // Branches of big chains (Aldi, Sixt, Fielmann …) carry a brand – not who we are looking for
    if (!t.name || t['brand:wikidata']) continue
    const website = cleanUrl(t.website || t['contact:website'] || t.url)
    const street = [t['addr:street'], t['addr:housenumber']].filter(Boolean).join(' ')
    out.push({
      osmId: `${e.type}/${e.id}`, name: t.name, category, branch: branchOf(t),
      kind: t.craft || t.office || t.healthcare || t.amenity || t.industrial || t.shop || t.tourism || t.social_facility || t.leisure || null,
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
