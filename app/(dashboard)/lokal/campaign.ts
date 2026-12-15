'use server'
import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canSendMail, getAccessToken } from '@/lib/google/oauth'
import { draftCampaign, personalLine, render, sendGmail, type CampaignFirm } from '@/lib/outreach/mailCampaign'
import { DEFAULT_SETTINGS, type CampaignSettings } from '@/lib/outreach/mailRender'
import { authorOf, SALES_PEOPLE } from '@/lib/akquise/content'

const PROJECT_ID = process.env.NEXT_PUBLIC_DEFAULT_PROJECT_ID!
const EMAIL = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i

export type Campaign = {
  id: string; name: string; search: string | null; briefing: string | null; subject: string | null; body: string | null
  address: 'du' | 'sie'; kind_labels: Record<string, string>; settings: CampaignSettings; status: string; sender_email: string | null; created_at: string
  counts: { queued: number; sent: number; failed: number; skipped: number; replied: number }
  preview?: CampaignFirm[] // two queued recipients for the preview
}

async function me() {
  const { data: { user } } = await (createClient() as any).auth.getUser()
  return user
}

const firmOf = (c: any): CampaignFirm => ({
  id: c.id, name: c.name, email: String(c.enrichment_data?.impressum?.email || '').trim().toLowerCase(),
  city: c.enrichment_data?.impressum?.address?.city?.trim() || null, branch: c.signal_hint ?? null, kind: c.enrichment_data?.osm?.kind ?? null,
  managers: Array.isArray(c.enrichment_data?.impressum?.managers) ? c.enrichment_data.impressum.managers : [],
})

// Personal first sentence for one recipient (kept on the recipient row, so preview and mail match)
async function personalFor(svc: any, r: { id: string; personal?: string | null }, firm: CampaignFirm, c: any, website: string | null) {
  if (r.personal) return r.personal
  const art = (firm.kind && c.kind_labels?.[firm.kind]) || firm.branch || 'Betrieb'
  const line = await personalLine(firm, { address: c.address, art, website, offer: c.settings?.offer }).catch(() => null)
  if (line) await svc.from('mail_campaign_recipients').update({ personal: line }).eq('id', r.id)
  return line
}

// Briefing + selected firms → campaign with an AI-written template. Firms without e-mail, opted out or already
// written to in an earlier campaign are left out (nobody gets the same cold mail twice).
export async function startCampaign(a: { ids: string[]; name: string; search: string | null; briefing: string; address: 'du' | 'sie'; settings?: CampaignSettings }): Promise<{ error: string | null; id?: string; recipients?: number; left?: number }> {
  const user = await me()
  if (!user) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  try {
    const rows: any[] = []
    for (let i = 0; i < a.ids.length; i += 150) {
      const { data } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').eq('project_id', PROJECT_ID).in('id', a.ids.slice(i, i + 150))
      rows.push(...(data || []))
    }
    const firms = rows.filter(c => !c.enrichment_data?.optOut).map(firmOf).filter(f => EMAIL.test(f.email))
    const emails = Array.from(new Set(firms.map(f => f.email)))
    const done = new Set<string>()
    for (let i = 0; i < emails.length; i += 150) {
      const { data } = await svc.from('mail_campaign_recipients').select('email').in('email', emails.slice(i, i + 150)).in('status', ['sent', 'replied'])
      for (const r of data || []) done.add(r.email)
    }
    const seen = new Set<string>()
    const list = firms.filter(f => !done.has(f.email) && !seen.has(f.email) && seen.add(f.email))
    if (!list.length) return { error: 'Keine Firma mit E-Mail-Adresse, die noch nicht angeschrieben wurde' }
    const settings = { ...DEFAULT_SETTINGS, ...(a.settings || {}) }
    const draft = await draftCampaign(svc, PROJECT_ID, { briefing: a.briefing, address: a.address, settings, senderEmail: user.email ?? null, firms: list })
    const { data: camp, error } = await svc.from('mail_campaigns').insert({
      project_id: PROJECT_ID, name: a.name.slice(0, 120), search: a.search, briefing: a.briefing.slice(0, 4000), subject: draft.subject, body: draft.body,
      address: a.address, kind_labels: draft.kindLabels, settings, sender_email: user.email ?? null, created_by: user.id,
    }).select('id').single()
    if (error) return { error: error.message }
    const { data: recs, error: e2 } = await svc.from('mail_campaign_recipients').insert(list.map(f => ({ campaign_id: camp.id, candidate_id: f.id, email: f.email }))).select('id, candidate_id')
    if (e2) return { error: e2.message }
    // Personal lines for the two preview recipients now; the rest is written right before each mail goes out
    if (settings.personal) {
      const site = new Map<string, string | null>(rows.map(c => [c.id, c.enrichment_data?.impressum?.website ?? null]))
      const campRow = { address: a.address, kind_labels: draft.kindLabels, settings }
      await Promise.all((recs || []).slice(0, 2).map((r: any) => {
        const firm = list.find(f => f.id === r.candidate_id)!
        return personalFor(svc, r, firm, campRow, site.get(r.candidate_id) ?? null)
      }))
    }
    revalidatePath('/lokal')
    return { error: null, id: camp.id, recipients: list.length, left: firms.length - list.length }
  } catch (e: any) {
    return { error: e?.message || 'Kampagne konnte nicht angelegt werden' }
  }
}

// Rewrite the template of an existing campaign (e.g. other offer). Only queued mails are affected; personal lines stay.
export async function redraftCampaign(id: string, settings: CampaignSettings, briefing: string): Promise<{ error: string | null }> {
  const user = await me()
  if (!user) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  try {
    const { data: camp } = await svc.from('mail_campaigns').select('id, address').eq('id', id).eq('project_id', PROJECT_ID).single()
    if (!camp) return { error: 'Kampagne nicht gefunden' }
    const { data: recs } = await svc.from('mail_campaign_recipients').select('candidate_id').eq('campaign_id', id).eq('status', 'queued').limit(500)
    const ids = (recs || []).map((r: any) => r.candidate_id)
    if (!ids.length) return { error: 'Keine offenen Empfänger mehr' }
    const rows: any[] = []
    for (let i = 0; i < ids.length; i += 150) {
      const { data } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').in('id', ids.slice(i, i + 150))
      rows.push(...(data || []))
    }
    const s = { ...DEFAULT_SETTINGS, ...settings }
    const draft = await draftCampaign(svc, PROJECT_ID, { briefing, address: camp.address, settings: s, senderEmail: user.email ?? null, firms: rows.map(firmOf) })
    const { error } = await svc.from('mail_campaigns').update({
      subject: draft.subject, body: draft.body, kind_labels: draft.kindLabels, settings: s, briefing: briefing.slice(0, 4000), updated_at: new Date().toISOString(),
    }).eq('id', id)
    if (error) return { error: error.message }
    // personal openings depend on the offer → write them again (two now for the preview, the rest when sending)
    await svc.from('mail_campaign_recipients').update({ personal: null }).eq('campaign_id', id).eq('status', 'queued')
    if (s.personal) {
      const { data: q } = await svc.from('mail_campaign_recipients').select('id, candidate_id').eq('campaign_id', id).eq('status', 'queued').limit(2)
      const campRow = { address: camp.address, kind_labels: draft.kindLabels, settings: s }
      await Promise.all((q || []).map((r: any) => {
        const row = rows.find(x => x.id === r.candidate_id)
        return row ? personalFor(svc, { id: r.id }, firmOf(row), campRow, row.enrichment_data?.impressum?.website ?? null) : null
      }))
    }
    revalidatePath('/lokal')
    return { error: null }
  } catch (e: any) {
    return { error: e?.message || 'Vorlage konnte nicht neu geschrieben werden' }
  }
}

// Delete a campaign. Nothing sent yet → row and recipients go away; otherwise open mails are skipped and the campaign archived,
// so the sent history (never mail the same address twice) stays.
export async function deleteCampaign(id: string): Promise<{ error: string | null }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  const { count } = await svc.from('mail_campaign_recipients').select('id', { count: 'exact', head: true }).eq('campaign_id', id).in('status', ['sent', 'replied'])
  if (!count) {
    const { error } = await svc.from('mail_campaigns').delete().eq('id', id).eq('project_id', PROJECT_ID)
    if (error) return { error: error.message }
  } else {
    await svc.from('mail_campaign_recipients').update({ status: 'skipped' }).eq('campaign_id', id).eq('status', 'queued')
    const { error } = await svc.from('mail_campaigns').update({ status: 'archived', updated_at: new Date().toISOString() }).eq('id', id).eq('project_id', PROJECT_ID)
    if (error) return { error: error.message }
  }
  revalidatePath('/lokal')
  return { error: null }
}

export async function saveCampaign(id: string, patch: { subject?: string; body?: string; address?: 'du' | 'sie'; name?: string }): Promise<{ error: string | null }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const { error } = await (createServiceClient() as any).from('mail_campaigns').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id).eq('project_id', PROJECT_ID)
  return { error: error?.message ?? null }
}

export async function removeRecipient(campaignId: string, candidateId: string): Promise<{ error: string | null }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const { error } = await (createServiceClient() as any).from('mail_campaign_recipients').update({ status: 'skipped' })
    .eq('campaign_id', campaignId).eq('candidate_id', candidateId).eq('status', 'queued')
  return { error: error?.message ?? null }
}

// "Abmelden" answer → never in a campaign again
export async function optOut(candidateId: string): Promise<{ error: string | null }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  const { data: c } = await svc.from('candidate_companies').select('enrichment_data').eq('id', candidateId).single()
  const { error } = await svc.from('candidate_companies').update({ enrichment_data: { ...(c?.enrichment_data || {}), optOut: new Date().toISOString() } }).eq('id', candidateId)
  await svc.from('mail_campaign_recipients').update({ status: 'skipped' }).eq('candidate_id', candidateId).eq('status', 'queued')
  revalidatePath('/lokal')
  return { error: error?.message ?? null }
}

// Sends the next queued mail of a campaign from the signed-in user's Gmail. The page calls this in a loop
// with a pause between mails, so a large list goes out spread over a few minutes, not as one burst.
export async function sendNext(campaignId: string): Promise<{ error: string | null; reconnect?: boolean; sent?: string; failed?: string; left: number }> {
  const user = await me()
  if (!user) return { error: 'Nicht angemeldet', left: 0 }
  const svc = createServiceClient() as any
  const { data: conn } = await svc.from('google_connections').select('*').eq('user_id', user.id).maybeSingle()
  if (!conn) return { error: 'Google ist nicht verbunden (Einstellungen → Google verbinden)', reconnect: true, left: 0 }
  if (!canSendMail(conn.scopes)) return { error: 'Zum Senden bitte Google unter Einstellungen einmal neu verbinden (Recht „E-Mails senden“)', reconnect: true, left: 0 }
  const { data: camp } = await svc.from('mail_campaigns').select('*').eq('id', campaignId).eq('project_id', PROJECT_ID).single()
  if (!camp?.subject || !camp?.body) return { error: 'Betreff und Text fehlen', left: 0 }
  const { data: next } = await svc.from('mail_campaign_recipients').select('id, candidate_id, email, personal').eq('campaign_id', campaignId).eq('status', 'queued').order('created_at').limit(1)
  const r = next?.[0]
  const countLeft = async () => (await svc.from('mail_campaign_recipients').select('id', { count: 'exact', head: true }).eq('campaign_id', campaignId).eq('status', 'queued')).count ?? 0
  if (!r) {
    await svc.from('mail_campaigns').update({ status: 'done', updated_at: new Date().toISOString() }).eq('id', campaignId)
    return { error: null, left: 0 }
  }
  // Claim it first, so a second open tab cannot send the same mail
  const { data: claimed } = await svc.from('mail_campaign_recipients').update({ status: 'sent', sent_at: new Date().toISOString() }).eq('id', r.id).eq('status', 'queued').select('id')
  if (!claimed?.length) return { error: null, left: await countLeft() }
  const { data: c } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').eq('id', r.candidate_id).single()
  const firm: CampaignFirm = { ...firmOf(c || { id: r.candidate_id, name: '' }), email: r.email, personal: r.personal }
  if (camp.settings?.personal && /\{\{\s*satz\s*\}\}/i.test(camp.body)) firm.personal = await personalFor(svc, r, firm, camp, c?.enrichment_data?.impressum?.website ?? null)
  const opts = { address: camp.address as 'du' | 'sie', kindLabels: camp.kind_labels || {} }
  const subject = render(camp.subject, firm, opts).replace(/\s+/g, ' ').trim()
  const body = render(camp.body, firm, opts)
  try {
    const token = await getAccessToken(svc, conn)
    const sent = await sendGmail(token, { from: conn.google_email, fromName: SALES_PEOPLE[authorOf(conn.google_email)].full, to: r.email, subject, body })
    await svc.from('mail_campaign_recipients').update({ subject, body, gmail_message_id: sent.id, gmail_thread_id: sent.threadId }).eq('id', r.id)
    if (camp.status === 'draft') await svc.from('mail_campaigns').update({ status: 'sending', updated_at: new Date().toISOString() }).eq('id', campaignId)
    return { error: null, sent: firm.name, left: await countLeft() }
  } catch (e: any) {
    await svc.from('mail_campaign_recipients').update({ status: 'failed', sent_at: null, error: String(e?.message || e).slice(0, 300) }).eq('id', r.id)
    // Auth or quota problems stop the loop; a single bad address does not
    const fatal = /Gmail (401|403|429)/.test(String(e?.message))
    return { error: fatal ? String(e.message) : null, failed: `${firm.name}: ${String(e?.message || e).slice(0, 120)}`, left: await countLeft() }
  }
}

