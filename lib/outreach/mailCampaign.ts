// E-mail campaigns for "Lokale Firmen": one briefing → one template with placeholders → rendered per firm
// and sent one by one from the sender's own Gmail (gmail.send scope). Server-only.
import { anthropicClient } from '@/lib/ai/client'
import { apiKey } from '@/lib/agents/firstMessage'
import { loadAkquise, AKQUISE_MODEL } from '@/lib/akquise/write'
import { loadSettings } from '@/lib/agents/registry'
import { authorOf } from '@/lib/akquise/content'

import { CAMPAIGN_OPTIONS, type CampaignFirm, type CampaignSettings } from './mailRender'
import { fetchHtml, textOf } from '@/lib/discovery/enrich'
import { MODEL as SMALL_MODEL } from '@/lib/agents/firstMessage'
export type { CampaignFirm } from './mailRender'
export { render } from './mailRender'
export type CampaignDraft = { subject: string; body: string; kindLabels: Record<string, string> }

const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['subject', 'body', 'kinds'],
  properties: {
    subject: { type: 'string' },
    body: { type: 'string' },
    kinds: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['key', 'label'], properties: { key: { type: 'string' }, label: { type: 'string' } } } },
  },
}

export async function draftCampaign(supabase: any, projectId: string, a: { briefing: string; address: 'du' | 'sie'; settings: CampaignSettings; senderEmail: string | null; firms: CampaignFirm[] }): Promise<CampaignDraft> {
  const key = apiKey()
  if (!key) throw new Error('KI ist noch nicht eingerichtet (API-Key fehlt).')
  const { cfg } = await loadAkquise(supabase, projectId)
  const mc = (await loadSettings(supabase, projectId)).mail_campaign.config
  const offer = a.settings.offer
  const noHireflow = offer === 'altoris' || offer === 'deepcheck'
  // the shared Altoris context names HireFlow as a tool; drop that line when HireFlow must not come up
  const context = noHireflow ? cfg.context.split('\n').filter(l => !/hireflow/i.test(l)).join('\n') : cfg.context
  const focus = offer === 'hireflow'
    ? 'Bezug: Personalsuche und Bewerbungen in solchen Betrieben (zu wenige oder unpassende Bewerber, viele Erstgespräche).'
    : offer === 'both'
      ? 'Bezug: ein typischer Engpass im Alltag solcher Betriebe (Personal, Abläufe oder Sichtbarkeit). Altoris ist der Rahmen, HireFlow höchstens ein Satz als konkretes Beispiel.'
      : 'Bezug: ein typischer Engpass im Alltag solcher Betriebe aus People, Processes oder Tech, z. B. gefunden werden (Website, Google-Profil), Anfragen und Rückrufe, Papier und Excel, alles hängt am Inhaber. Wähle EINEN Punkt, der zur Branche passt, statt alle aufzuzählen. Es geht NICHT um Personalsuche oder Recruiting-Software. HireFlow darf nicht vorkommen, auch nicht als Signatur.'
  const goal = noHireflow && a.settings.goal === 'trial' ? 'call' : a.settings.goal
  const sender = cfg.voices[authorOf(a.senderEmail)]
  const count = (f: (x: CampaignFirm) => string | null) => {
    const m = new Map<string, number>()
    for (const x of a.firms) { const k = f(x); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
    return Array.from(m.entries()).sort((x, y) => y[1] - x[1])
  }
  const kinds = count(f => f.kind), cities = count(f => f.city), branches = count(f => f.branch)
  const system = `${sender.voice}

ÜBER ALTORIS:
${context}

ANGEBOT DIESER KAMPAGNE (nur das pitchen): ${mc.offers[offer]}
${focus}
STIL: ${mc.style}
ZIEL: ${CAMPAIGN_OPTIONS.goal[goal]}${goal === 'trial' ? ' (kostenloser Plan, ohne Druck)' : goal === 'demo' ? ' (kurze Demo oder ein konkretes Angebot anbieten)' : goal === 'reply' ? ' (eine echte Frage, noch kein Termin)' : ' (etwa 15 Minuten, ohne Termine zu diktieren)'}
TON: ${a.settings.tone === 'locker' ? 'locker und nahbar, wie unter Unternehmern' : 'sachlich und knapp'}

${cfg.rules}

AUFGABE: Schreibe EINE kurze Akquise-E-Mail als Vorlage, die an viele kleine lokale Betriebe geht (Liste unten). Sie wird pro Firma nur über Platzhalter angepasst, also darf nichts darin stehen, was nur auf eine einzelne Firma zutrifft.
- Platzhalter (genau so schreiben): {{anrede}} (komplette Anredezeile, z. B. „Hallo Team von Müller Elektro,“), {{firma}}, {{ort}}, {{branche}} (z. B. Handwerk), {{art}} (deutsches Wort für die Art des Betriebs, z. B. Tischlerei).
- Erste Zeile ist {{anrede}}.${a.settings.personal ? ' Der erste Satz danach ist genau {{satz}} (ein pro Firma automatisch erzeugter persönlicher Satz). Schreib den Rest so, dass er direkt daran anschließt, aber auch ohne ihn funktioniert.' : ''} Danach höchstens ${a.settings.length === 'kurz' ? 70 : 120} Wörter. Ein konkreter Bezug auf die Situation solcher Betriebe (siehe „Bezug“), dann in einem Satz das Angebot, dann der Call-to-Action passend zum Ziel.
- ${a.address === 'du' ? 'Duze die Empfänger.' : 'Sieze die Empfänger.'}
- Am Ende Signatur: ${sender.full}, Co-Founder ${offer === 'hireflow' ? 'HireFlow by Altoris' : 'Altoris'}, altoris.one
- Danach eine Leerzeile und genau dieser Satz: ${a.address === 'du' ? '„Wenn du keine weiteren Nachrichten möchtest, antworte einfach kurz mit „Abmelden“.“' : '„Wenn Sie keine weiteren Nachrichten möchten, antworten Sie einfach kurz mit „Abmelden“.“'}
- Betreff: kurz, sachlich, ohne Werbewörter, darf {{ort}} oder {{art}} enthalten.
- kinds: für jeden OSM-Wert aus „Arten“ unten ein deutsches Wort im Singular für die Art des Betriebs (z. B. carpenter → Tischlerei, electrician → Elektrobetrieb, hairdresser → Friseursalon).`
  const user = `BRIEFING VON ${sender.first.toUpperCase()}:
${a.briefing.trim() || '(keins)'}

LISTE: ${a.firms.length} Firmen
Branchen: ${branches.slice(0, 8).map(([k, n]) => `${k} (${n})`).join(', ') || 'unbekannt'}
Orte: ${cities.slice(0, 8).map(([k, n]) => `${k} (${n})`).join(', ') || 'unbekannt'}
Arten: ${kinds.slice(0, 40).map(([k]) => k).join(', ') || 'keine'}
Beispiele: ${a.firms.slice(0, 8).map(f => f.name).join(' · ')}`
  const res = await anthropicClient(key).messages.create({
    model: AKQUISE_MODEL, max_tokens: 2500,
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system, messages: [{ role: 'user', content: user }],
  } as any)
  if (res.stop_reason === 'refusal') throw new Error('Die KI hat die Anfrage abgelehnt.')
  const out = JSON.parse((res.content.find((b: any) => b.type === 'text') as any)?.text || '{}')
  const kindLabels: Record<string, string> = {}
  for (const k of out.kinds || []) if (k?.key && k?.label) kindLabels[String(k.key)] = String(k.label)
  return { subject: String(out.subject || '').trim(), body: String(out.body || '').trim(), kindLabels }
}

// RFC 2047 for non-ASCII headers
const encodeHeader = (s: string) => /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s, 'utf8').toString('base64')}?=`

export async function sendGmail(token: string, m: { from: string; fromName: string; to: string; subject: string; body: string }) {
  const raw = [
    `From: ${encodeHeader(m.fromName)} <${m.from}>`,
    `To: ${m.to}`,
    `Subject: ${encodeHeader(m.subject)}`,
    `List-Unsubscribe: <mailto:${m.from}?subject=Abmelden>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(m.body.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n')
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: Buffer.from(raw, 'utf8').toString('base64url') }),
    signal: AbortSignal.timeout(15_000),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`Gmail ${res.status}: ${data?.error?.message || 'Senden fehlgeschlagen'}`)
  return { id: data.id as string, threadId: data.threadId as string }
}

// One sentence per firm that shows we looked at it: from its homepage (title + description + first text) and
// what OSM / the Impressum say. Nothing invented; falls back to the kind of business in its town.
export async function personalLine(f: CampaignFirm, a: { address: 'du' | 'sie'; art: string; website: string | null }): Promise<string | null> {
  const key = apiKey()
  if (!key) return null
  let site = ''
  if (a.website) {
    const page = await fetchHtml(a.website, 6_000).catch(() => null)
    if (page) {
      const title = (page.html.match(/<title[^>]*>([^<]{0,200})/i) || [])[1] || ''
      const desc = (page.html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']{0,400})/i) || [])[1] || ''
      site = `Titel: ${title}\nBeschreibung: ${desc}\nText: ${textOf(page.html).slice(0, 1200)}`
    }
  }
  const res = await anthropicClient(key).messages.create({
    model: SMALL_MODEL, max_tokens: 200,
    system: `Du schreibst EINEN deutschen Satz (höchstens 25 Wörter) für den Anfang einer E-Mail an einen kleinen Betrieb. Er zeigt, dass wir uns genau diese Firma angesehen haben: etwas Konkretes aus den Angaben (Spezialisierung, Leistung, Gründungsjahr, Familienbetrieb, Region). ${a.address === 'du' ? 'Duzen (ihr/euch).' : 'Siezen.'} Nur Fakten aus den Angaben, nichts erfinden, kein Lob mit Superlativen, keine Gedankenstriche, keine Ausrufezeichen, nicht mit „Ich“ beginnen. Wenn nichts Konkretes da ist, ein schlichter Satz über ${a.art} in ${f.city || 'der Region'}. Antworte nur mit dem Satz.`,
    messages: [{ role: 'user', content: `Firma: ${f.name}\nArt: ${a.art}\nOrt: ${f.city || '?'}\n${site || 'Keine Website-Daten.'}` }],
  } as any)
  const text = ((res.content.find((b: any) => b.type === 'text') as any)?.text || '').trim().replace(/^["„]|["“]$/g, '')
  return text && text.length < 300 ? text : null
}

// Replies arrive through the Gmail sync (table emails): an inbound mail in the thread of a sent campaign mail,
// or from the recipient's address after sending. "Abmelden" in the reply → opt-out.
export async function syncReplies(svc: any): Promise<number> {
  const { data: sent } = await svc.from('mail_campaign_recipients').select('id, candidate_id, email, gmail_thread_id, sent_at').eq('status', 'sent').limit(2000)
  if (!sent?.length) return 0
  const threads = sent.map((r: any) => r.gmail_thread_id).filter(Boolean)
  const found: any[] = []
  for (let i = 0; i < threads.length; i += 150) {
    const { data } = await svc.from('emails').select('thread_id, from_email, snippet, sent_at').eq('direction', 'inbound').in('thread_id', threads.slice(i, i + 150))
    found.push(...(data || []))
  }
  const emails = Array.from(new Set(sent.map((r: any) => r.email)))
  for (let i = 0; i < emails.length; i += 150) {
    const { data } = await svc.from('emails').select('thread_id, from_email, snippet, sent_at').eq('direction', 'inbound').in('from_email', emails.slice(i, i + 150))
    found.push(...(data || []))
  }
  let n = 0
  for (const r of sent) {
    const hit = found.find(e => (e.thread_id && e.thread_id === r.gmail_thread_id) || (String(e.from_email).toLowerCase() === r.email && new Date(e.sent_at) > new Date(r.sent_at)))
    if (!hit) continue
    n++
    await svc.from('mail_campaign_recipients').update({ status: 'replied', reply_snippet: String(hit.snippet || '').slice(0, 300), replied_at: hit.sent_at }).eq('id', r.id)
    if (/abmelden|keine (weiteren )?(nachrichten|mails|e-mails)|unsubscribe|nicht mehr (an)?schreiben/i.test(hit.snippet || '')) {
      const { data: c } = await svc.from('candidate_companies').select('enrichment_data').eq('id', r.candidate_id).single()
      await svc.from('candidate_companies').update({ enrichment_data: { ...(c?.enrichment_data || {}), optOut: hit.sent_at } }).eq('id', r.candidate_id)
    }
  }
  return n
}
