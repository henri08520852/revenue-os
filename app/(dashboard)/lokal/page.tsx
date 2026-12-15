import { createClient, createServiceClient } from '@/lib/supabase/server'
import { employerKey } from '@/lib/discovery/hiring'
import LocalFirms, { type LocalFirm } from './LocalFirms'
import type { Campaign } from './campaign'
import { syncReplies } from '@/lib/outreach/mailCampaign'
import { loadSettings } from '@/lib/agents/registry'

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
  // Campaigns (service client: the tables have no RLS policies, the page is behind login)
  const svc = createServiceClient() as any
  await syncReplies(svc).catch(() => 0)
  const [{ data: camps }, { data: recips }] = await Promise.all([
    svc.from('mail_campaigns').select('*').eq('project_id', PROJECT_ID).neq('status', 'archived').order('created_at', { ascending: false }).limit(50),
    svc.from('mail_campaign_recipients').select('campaign_id, candidate_id, email, status, sent_at, personal, reply_snippet').limit(20000),
  ])
  const counts = new Map<string, Campaign['counts']>()
  const mailed = new Map<string, { status: string; at: string | null; reply: string | null }>()
  for (const r of recips || []) {
    const c = counts.get(r.campaign_id) ?? { queued: 0, sent: 0, failed: 0, skipped: 0, replied: 0 }
    if (r.status in c) (c as any)[r.status]++
    if (r.status === 'replied') c.sent++
    counts.set(r.campaign_id, c)
    // Strongest state per firm wins: replied > sent > queued > rest
    const rank = (x: string) => ['replied', 'sent', 'queued'].indexOf(x) === -1 ? 9 : ['replied', 'sent', 'queued'].indexOf(x)
    const prev = mailed.get(r.candidate_id)
    if (!prev || rank(r.status) < rank(prev.status)) mailed.set(r.candidate_id, { status: r.status, at: r.sent_at, reply: r.reply_snippet ?? null })
  }
  const byId = new Map<string, any>((data || []).map((c: any) => [c.id, c]))
  const previewOf = (campaignId: string) => (recips || []).filter((r: any) => r.campaign_id === campaignId && r.status === 'queued' && byId.has(r.candidate_id)).sort((a: any, b: any) => (b.personal ? 1 : 0) - (a.personal ? 1 : 0)).slice(0, 2)
    .map((r: any) => { const c = byId.get(r.candidate_id); return { id: c.id, name: c.name, email: r.email, personal: r.personal ?? null, managers: c.enrichment_data?.impressum?.managers ?? [], city: c.enrichment_data?.impressum?.address?.city?.trim() || null, branch: c.signal_hint ?? null, kind: c.enrichment_data?.osm?.kind ?? null } })
  const campaigns: Campaign[] = (camps || []).map((c: any) => ({ ...c, counts: counts.get(c.id) ?? { queued: 0, sent: 0, failed: 0, skipped: 0, replied: 0 }, preview: previewOf(c.id) }))
  // Same firm also in Heiße Firmen = it is hiring right now
  const hiringKeys = new Set<string>((hiring || []).map((h: any) => employerKey(h.name)).filter(Boolean))
  const firms: LocalFirm[] = (data || []).map((c: any) => ({
    id: c.id, name: c.name, category: c.signal_hint, search: c.places_query,
    kind: c.enrichment_data?.osm?.kind ?? null, imp: c.enrichment_data?.impressum ?? null,
    websiteRead: !!c.enrichment_data?.websiteRead, hiring: hiringKeys.has(employerKey(c.name)),
    optOut: !!c.enrichment_data?.optOut, mailed: mailed.get(c.id) ?? null,
  }))
  const agent = (await loadSettings(supabase, PROJECT_ID as string)).mail_campaign.config
  const defaults = { address: agent.address, personal: agent.personal, pauseSeconds: agent.pauseSeconds }
  return <LocalFirms firms={firms} campaigns={campaigns} defaults={defaults} />
}
