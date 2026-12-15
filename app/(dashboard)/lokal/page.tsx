import { createClient } from '@/lib/supabase/server'
import { employerKey } from '@/lib/discovery/hiring'
import LocalFirms, { type LocalFirm } from './LocalFirms'

export const dynamic = 'force-dynamic'
export const maxDuration = 60 // search and website reading run inline

const PROJECT_ID = process.env.NEXT_PUBLIC_DEFAULT_PROJECT_ID

export default async function LocalPage() {
  const supabase = createClient() as any
  const [{ data }, { data: hiring }] = await Promise.all([
    supabase.from('candidate_companies').select('id, name, signal_hint, places_query, enrichment_data, created_at')
      .eq('project_id', PROJECT_ID).eq('source_type', 'osm').eq('status', 'pending')
      .order('created_at', { ascending: false }).limit(5000),
    supabase.from('candidate_companies').select('name').eq('project_id', PROJECT_ID).eq('source_type', 'hiring').eq('status', 'pending').limit(5000),
  ])
  // Same firm also in Heiße Firmen = it is hiring right now
  const hiringKeys = new Set<string>((hiring || []).map((h: any) => employerKey(h.name)).filter(Boolean))
  const firms: LocalFirm[] = (data || []).map((c: any) => ({
    id: c.id, name: c.name, category: c.signal_hint, search: c.places_query,
    kind: c.enrichment_data?.osm?.kind ?? null, imp: c.enrichment_data?.impressum ?? null,
    websiteRead: !!c.enrichment_data?.websiteRead, hiring: hiringKeys.has(employerKey(c.name)),
  }))
  return <LocalFirms firms={firms} />
}
