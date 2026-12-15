// E-mail campaigns for "Lokale Firmen": one briefing → one template with placeholders → rendered per firm
// and sent one by one from the sender's own Gmail (gmail.send scope). Server-only.
import { anthropicClient } from '@/lib/ai/client'
import { apiKey } from '@/lib/agents/firstMessage'
import { loadAkquise, AKQUISE_MODEL } from '@/lib/akquise/write'
import { authorOf } from '@/lib/akquise/content'

import type { CampaignFirm } from './mailRender'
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

export async function draftCampaign(supabase: any, projectId: string, a: { briefing: string; address: 'du' | 'sie'; senderEmail: string | null; firms: CampaignFirm[] }): Promise<CampaignDraft> {
  const key = apiKey()
  if (!key) throw new Error('KI ist noch nicht eingerichtet (API-Key fehlt).')
  const { cfg } = await loadAkquise(supabase, projectId)
  const sender = cfg.voices[authorOf(a.senderEmail)]
  const count = (f: (x: CampaignFirm) => string | null) => {
    const m = new Map<string, number>()
    for (const x of a.firms) { const k = f(x); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
    return Array.from(m.entries()).sort((x, y) => y[1] - x[1])
  }
  const kinds = count(f => f.kind), cities = count(f => f.city), branches = count(f => f.branch)
  const system = `${sender.voice}

${cfg.context}

ANGEBOT: ${cfg.offers.hireflow}

${cfg.rules}

AUFGABE: Schreibe EINE kurze Akquise-E-Mail als Vorlage, die an viele kleine lokale Betriebe geht (Liste unten). Sie wird pro Firma nur über Platzhalter angepasst, also darf nichts darin stehen, was nur auf eine einzelne Firma zutrifft.
- Platzhalter (genau so schreiben): {{anrede}} (komplette Anredezeile, z. B. „Hallo Team von Müller Elektro,“), {{firma}}, {{ort}}, {{branche}} (z. B. Handwerk), {{art}} (deutsches Wort für die Art des Betriebs, z. B. Tischlerei).
- Erste Zeile ist {{anrede}}. Danach höchstens 90 Wörter. Ein konkreter Bezug auf die Situation solcher Betriebe (Personal finden, Bewerbungen sichten, wenig Zeit), dann in einem Satz, wie HireFlow hilft, dann eine leicht zu beantwortende Frage.
- ${a.address === 'du' ? 'Duze die Empfänger.' : 'Sieze die Empfänger.'}
- Am Ende Signatur: ${sender.full}, Co-Founder HireFlow by Altoris, altoris.one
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
