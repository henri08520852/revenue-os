'use server'
// CRM company → "Website lesen": find the website (known URL/domain, else Google/name.de), read the start page,
// keep a short AI summary in current_metrics.website. The message writer uses it as a fact.
import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { getTeamContext } from '@/lib/team'
import { anthropicClient } from '@/lib/ai/client'
import { apiKey, findWebsite } from '@/lib/agents/firstMessage'
import { fetchHtml, textOf } from '@/lib/discovery/enrich'

const MODEL = process.env.AI_MODEL || 'claude-haiku-5-5'

export async function readCompanyWebsite(companyId: string): Promise<{ error: string | null }> {
  try {
    const { me, denied } = await getTeamContext()
    if (!me || denied) return { error: 'Nicht angemeldet' }
    const supabase = createClient() as any
    const { data: c } = await supabase.from('companies').select('id, name, domain, website_url, current_metrics').eq('id', companyId).single()
    if (!c) return { error: 'Firma nicht gefunden' }
    const site = c.website_url || (c.domain ? `https://${c.domain}` : null) || await findWebsite(c.name)
    if (!site) return { error: 'Keine Website gefunden. Trag sie unter „Website“ ein, dann klappt es.' }
    const page = await fetchHtml(site, 9000)
    if (!page) return { error: `Website ${site} war nicht erreichbar` }
    const text = textOf(page.html).slice(0, 7000)
    if (text.length < 200) return { error: 'Auf der Website stand zu wenig Text' }
    const key = apiKey()
    if (!key) return { error: 'KI ist noch nicht eingerichtet (API-Key fehlt).' }
    const res = await anthropicClient(key).messages.create({
      model: MODEL, max_tokens: 600,
      messages: [{ role: 'user', content: `Startseite von ${c.name} (${page.url}):\n---\n${text}\n---\nFasse in 3 bis 6 kurzen Stichpunkten auf Deutsch zusammen, was für eine Nachricht an die Firma nützlich ist: was sie macht und für wen, Branche, Standorte, Größe oder Wachstum, aktuelle Neuigkeiten oder Karriere-Hinweise. Nur was dasteht, nichts erfinden. Nur die Stichpunkte, jeweils mit „- “.` }],
    } as any)
    const summary = String((res.content.find((b: any) => b.type === 'text') as any)?.text || '').trim().slice(0, 1500)
    if (!summary) return { error: 'Keine Zusammenfassung erhalten, bitte nochmal versuchen' }
    const origin = new URL(page.url).origin
    const patch: Record<string, unknown> = {
      current_metrics: { ...(c.current_metrics || {}), website: { url: origin, summary, at: new Date().toISOString() } },
      last_enriched_at: new Date().toISOString(),
    }
    if (!c.website_url) patch.website_url = origin
    if (!c.domain) patch.domain = new URL(origin).hostname.replace(/^www\./, '')
    const { error } = await supabase.from('companies').update(patch).eq('id', companyId)
    if (error) return { error: error.message }
    revalidatePath(`/companies/${companyId}`)
    return { error: null }
  } catch (e: any) {
    return { error: e?.message || 'Website konnte nicht gelesen werden' }
  }
}
