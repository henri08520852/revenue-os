'use server'
import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { canSendMail, getAccessToken } from '@/lib/google/oauth'
import { draftCampaign, personalLine, render, sendGmail, type CampaignFirm } from '@/lib/outreach/mailCampaign'
import { DEFAULT_SETTINGS, type CampaignSettings } from '@/lib/outreach/mailRender'
import { authorOf, SALES_PEOPLE } from '@/lib/akquise/content'
import { readCompany } from '@/lib/discovery/enrich'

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

// OSM firms often came with an e-mail, so their Impressum was never read → no managing director for the greeting.
// Read it once (capped), keep OSM contact data, mark websiteRead. Returns the (updated) candidate row.
async function ensureImpressum(svc: any, c: any, capMs = 12_000): Promise<any> {
  const old = c?.enrichment_data?.impressum
  if (!c || !old?.website || c.enrichment_data?.websiteRead) return c
  const info = await Promise.race([
    readCompany(c.name, old.address?.country ?? 'DE', null, old.website),
    new Promise<null>(r => setTimeout(() => r(null), capMs)),
  ]).catch(() => null)
  const impressum = info
    ? { ...info, email: old.email || info.email, phone: old.phone || info.phone, address: old.address || info.address || null, note: info.note ?? 'OpenStreetMap + Website' }
    : { ...old, note: 'Website nicht erreichbar' }
  const enrichment_data = { ...c.enrichment_data, impressum, websiteRead: new Date().toISOString() }
  await svc.from('candidate_companies').update({ enrichment_data }).eq('id', c.id)
  return { ...c, enrichment_data }
}

// Read the Impressum of all recipients not read yet (a few at a time, within the 60 s limit)
export async function readRecipientSites(campaignId: string): Promise<{ error: string | null; read?: number; found?: number; left?: number }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  const { data: recs } = await svc.from('mail_campaign_recipients').select('candidate_id').eq('campaign_id', campaignId).eq('status', 'queued').limit(1000)
  const ids = (recs || []).map((r: any) => r.candidate_id)
  const rows: any[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').in('id', ids.slice(i, i + 150))
    rows.push(...(data || []))
  }
  const queue = rows.filter(c => c.enrichment_data?.impressum?.website && !c.enrichment_data?.websiteRead)
  const total = queue.length
  const deadline = Date.now() + 40_000
  let read = 0, found = 0
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (queue.length && Date.now() < deadline - 13_000) {
      const c = await ensureImpressum(svc, queue.shift())
      read++
      if (c?.enrichment_data?.impressum?.managers?.length) found++
    }
  }))
  revalidatePath('/lokal')
  return { error: null, read, found, left: total - read }
}

// Personal first sentence for one recipient (kept on the recipient row, so preview and mail match)
async function personalFor(svc: any, r: { id: string; personal?: string | null }, firm: CampaignFirm, c: any, website: string | null) {
  if (r.personal) return r.personal
  const art = (firm.kind && c.kind_labels?.[firm.kind]) || firm.branch || 'Betrieb'
  const opts = { address: c.address, art, offer: c.settings?.offer }
  // website unreachable or too slow → still write a general opening instead of none
  let err = ''
  const note = (e: any) => { err = String(e?.message || e).slice(0, 300); console.error('personalLine', firm.name, err); return null }
  let line = await personalLine(firm, { ...opts, website }).catch(note)
  if (!line && website) line = await personalLine(firm, { ...opts, website: null }).catch(note)
  // keep the reason on the row (column error) so a failure can be looked at later
  await svc.from('mail_campaign_recipients').update(line ? { personal: line, error: null } : { error: `Einstieg: ${err || 'leer'}` }).eq('id', r.id)
  if (!line) throw new Error(err || 'Einstieg konnte nicht geschrieben werden')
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
    // personal openings are written from the browser (preview, on click, "alle schreiben") and at send time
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

export type Recipient = CampaignFirm & { status: string; website: string | null; read: boolean }

// All recipients of a campaign, for the clickable list in the editor
export async function listRecipients(campaignId: string): Promise<{ error: string | null; recipients?: Recipient[] }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  const { data: recs, error } = await svc.from('mail_campaign_recipients').select('candidate_id, email, status, personal').eq('campaign_id', campaignId).limit(1000)
  if (error) return { error: error.message }
  const ids = (recs || []).map((r: any) => r.candidate_id)
  const rows: any[] = []
  for (let i = 0; i < ids.length; i += 150) {
    const { data } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').in('id', ids.slice(i, i + 150))
    rows.push(...(data || []))
  }
  const byId = new Map(rows.map(c => [c.id, c]))
  const order: Record<string, number> = { queued: 0, sent: 1, replied: 1, failed: 2, skipped: 3 }
  const recipients = (recs || []).filter((r: any) => byId.has(r.candidate_id)).map((r: any) => {
    const c = byId.get(r.candidate_id)
    return { ...firmOf(c), email: r.email, personal: r.personal ?? null, status: r.status, website: c.enrichment_data?.impressum?.website ?? null, read: !!c.enrichment_data?.websiteRead }
  }).sort((a: Recipient, b: Recipient) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || a.name.localeCompare(b.name, 'de'))
  return { error: null, recipients }
}

// Write (or rewrite) the personal opening for one recipient on demand
export async function writePersonal(campaignId: string, candidateId: string): Promise<{ error: string | null; personal?: string | null; managers?: string[] }> {
  if (!(await me())) return { error: 'Nicht angemeldet' }
  const svc = createServiceClient() as any
  const { data: camp } = await svc.from('mail_campaigns').select('address, kind_labels, settings').eq('id', campaignId).eq('project_id', PROJECT_ID).single()
  const { data: r } = await svc.from('mail_campaign_recipients').select('id, status').eq('campaign_id', campaignId).eq('candidate_id', candidateId).single()
  const { data: c0 } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').eq('id', candidateId).single()
  if (!camp || !r || !c0) return { error: 'Empfänger nicht gefunden' }
  if (r.status !== 'queued') return { error: 'Schon gesendet' }
  const c = await ensureImpressum(svc, c0)
  let personal: string | null = null
  try { personal = await personalFor(svc, { id: r.id }, firmOf(c), camp, c.enrichment_data?.impressum?.website ?? null) }
  catch (e: any) { return { error: `Einstieg nicht geschrieben: ${e?.message || e}`, managers: firmOf(c).managers } }
  return { error: null, personal, managers: firmOf(c).managers }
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
  const { data: c0 } = await svc.from('candidate_companies').select('id, name, signal_hint, enrichment_data').eq('id', r.candidate_id).single()
  const c = await ensureImpressum(svc, c0, 10_000) // managing director for the greeting
  const firm: CampaignFirm = { ...firmOf(c || { id: r.candidate_id, name: '' }), email: r.email, personal: r.personal }
  if (camp.settings?.personal && /\{\{\s*satz\s*\}\}/i.test(camp.body)) firm.personal = await personalFor(svc, r, firm, camp, c?.enrichment_data?.impressum?.website ?? null).catch(() => null)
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

