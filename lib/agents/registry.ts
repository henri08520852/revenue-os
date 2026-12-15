// Agents & workflows shown in the command center (/agents).
// Workflows are fixed rules (no AI, free, predictable); agents use the Claude API and cost a little per run.
// Everything that would leave the house (messages) lands in the approval queue first.

import { DEFAULT_PLAYBOOKS, mergePlaybooks, type Playbook } from '@/lib/outreach/playbooks'
import { DEFAULT_BASE_TEXTS, DEFAULT_INDUSTRIES, mergeBaseTexts, mergeIndustries, type IndustryBlock, type SegmentKey } from '@/lib/outreach/segments'
export type SequenceStep = { day: number; title: string; type: 'todo' | 'call' | 'email' | 'follow_up'; draft?: boolean; letter?: boolean }

// Tuned for "Heiße Firmen": no cold e-mail – LinkedIn first, phone via the switchboard, letter to the management
export const DEFAULT_STEPS: SequenceStep[] = [
  { day: 0, title: 'Ansprechpartner finden & auf LinkedIn vernetzen (HR + Geschäftsführung)', type: 'todo', draft: true },
  { day: 3, title: 'LinkedIn: Erste Nachricht senden (nach Annahme)', type: 'todo', draft: true },
  { day: 6, title: 'Anrufen (Zentrale → Personalabteilung)', type: 'call' },
  { day: 8, title: 'Brief an die Geschäftsführung senden', type: 'todo', letter: true },
  { day: 14, title: 'Nachfassen auf LinkedIn', type: 'follow_up' },
]

export const DEFAULT_PITCH = 'HireFlow (hireflow.one) ist ein KI-Prescreening fürs Recruiting: Bewerbende beantworten rollenbezogene Fragen, HireFlow strukturiert die Antworten, macht sie vergleichbar und zeigt vor dem ersten Gespräch, wer wirklich passt – z. B. aus 20 Bewerbungen die drei relevantesten Profile. So entstehen weniger Erstgespräche ohne Match. Gegründet von Henri und Simon, die selbst inhouse in Recruiting und HR gearbeitet haben.'

// Base text: fixed sentences stay as they are, the agent only writes the {{…}} parts for each person
export const DEFAULT_BASE_TEXT = `{{anrede}}

{{anlass}} {{schmerz}}

Mein Partner Simon und ich haben selbst inhouse in Recruiting und HR gearbeitet. Daraus ist HireFlow entstanden: {{ergebnis}}

Schau gern rein: hireflow.one/business. {{frage}}

Beste Grüße
{{absender}}`

export const DEFAULT_OFFER = ''
export const DEFAULT_LINK = 'hireflow.one/business'
export const DEFAULT_STYLE = 'Kurz und auf Augenhöhe, nicht verkäuferisch. Ein Gedanke pro Absatz, einfache Wörter statt Fachjargon. Nicht mit „Ich“ beginnen. Nie „kein Sales Pitch“ schreiben. Abschluss: Link, dann eine offene Frage, wie sie es heute lösen.'

// Second audience: recruitment agencies (Personalvermittlungen) – own pitch, examples and structure
export const AGENCY_PITCH = 'HireFlow (hireflow.one) für Personalvermittlungen: Interviews und Kandidatenantworten werden automatisch ausgewertet, Kandidaten strukturiert verglichen und die wichtigsten Punkte stehen direkt für die Vorstellung beim Kunden bereit. So landet eine gute Shortlist schneller beim Kunden und Recruiter:innen verbringen weniger Zeit mit Notizen und Protokollen.'
export const AGENCY_EXAMPLES = `Hi Constantin,

ich habe gesehen, dass ihr bei hiral Fach- und Führungskräfte für eure Kunden vermittelt. In der Vermittlung entscheidet oft, wie schnell eine gute Shortlist beim Kunden liegt – und dazwischen stecken viele Interviews und Notizen.

Mit HireFlow werten Agenturen Interviews und Kandidatenantworten automatisch aus, vergleichen Kandidaten strukturiert und haben die wichtigsten Punkte direkt für die Kundenvorstellung parat.

Mich interessiert, wie ihr das heute macht: Wo kostet es euch am meisten Zeit?

Beste Grüße
Henri`
export type AgencyConfig = { pitch: string; examples: string; link: string }
export const AGENCY_RE = /personalvermittl|arbeitsvermittl|personaldienst|personalberatung|personal[- ]?service|personalleasing|zeitarbeit|arbeitnehmerüberlassung|headhunt|executive search|direct search|recruiting[- ]?(agentur|agency|partner|unternehmen)|personalagentur|staffing|talent (solutions|partners)|recruitment (agency|consultants?)/i

// Henri's messages that worked – the agent copies the style, not the wording
export const DEFAULT_EXAMPLES = `Hallo Tessa,

ich bin über deine Verantwortung für People und Recruiting bei CON-iNG gestolpert. Gerade bei Engineering- und Beratungsrollen kann die erste Qualifizierung schnell viel Zeit binden.

HireFlow strukturiert Kandidatenantworten rollenbezogen, macht sie vergleichbar und liefert vor dem ersten Gespräch konkrete Evidenz. So entstehen schneller belastbare Shortlists.

Ein kurzer Überblick: hireflow.one/business. Wie löst ihr die Vorauswahl aktuell?

Beste Grüße
Henri

---

Hi Lennard,

ich habe gesehen, dass ihr Unterstützung im Recruiting und in People Operations sucht. Da Recruiting noch nah am Gründungsteam liegt, bindet die erste Auswahl schnell wertvolle Zeit.

Mein Partner Simon und ich haben selbst inhouse in Recruiting und HR gearbeitet. Daraus ist HireFlow entstanden: ein Prescreening mit KI, das aus 20 Bewerbungen die drei relevantesten Profile herausfiltert, bevor ein Kalendertermin entsteht.

Schau gern rein: hireflow.one/business. Mich interessiert, wie ihr Prescreening aktuell löst.

Beste Grüße
Henri`

export const DEFAULT_LETTER = `{{anrede}},

{{anlass}}

{{absatz}}

Gern zeige ich Ihnen in 20 Minuten, wie das bei {{firma}} aussehen könnte – unverbindlich und ganz konkret an Ihren aktuellen Stellen. Ich melde mich dazu in den nächsten Tagen telefonisch bei Ihnen.`

export type LetterConfig = { sender: string; subject: string; template: string; closing: string; signer: string; signerTitle: string; contact: string }

// E-mail campaigns to local firms (Lokale Firmen): what we pitch per offer, editable under Agents
export type MailCampaignConfig = {
  offers: { hireflow: string; altoris: string; both: string; deepcheck: string }
  style: string; address: 'du' | 'sie'; personal: boolean; pauseSeconds: number
}
export const DEFAULT_MAIL_CAMPAIGN: MailCampaignConfig = {
  offers: {
    hireflow: 'HireFlow: Bewerber führen ein kurzes Erstinterview per Link mit einer KI, der Betrieb bekommt eine strukturierte Auswertung und spricht nur noch mit denen, die wirklich passen. Spart vor allem die vielen ersten Gespräche. Kostenlos testbar (hireflow.one).',
    altoris: `Altoris (altoris.one) hilft Betrieben, die mehr Arbeit haben als Struktur, sauber aufgestellt zu sein. Wir schauen gemeinsam mit dem Inhaber auf drei Dinge, weil die Ursache fast nie an einer Stelle liegt:
People: wer macht was, wo fehlt jemand, wie viel Wissen steckt nur im Kopf des Chefs, wie gut läuft Einarbeitung und Übergabe.
Processes: wie ein Auftrag wirklich durch den Betrieb läuft, vom Anruf über Angebot, Termin und Material bis zur Rechnung, und wo er hängen bleibt.
Tech: welche einfachen Werkzeuge Papier, Excel und Doppelerfassung ersetzen können, KI nur da, wo sie wirklich Arbeit abnimmt.
Ergebnis: klare Befunde, was zuerst angegangen wird, und auf Wunsch Hilfe bei der Umsetzung. Hands-on statt Folien. Einfach erklären, keine Beraterwörter. Kein Marketing, keine Website, kein Google-Profil. HireFlow NICHT erwähnen.`,
    both: 'Altoris (altoris.one) schaut bei Betrieben auf People, Processes und Tech: wo es im Alltag hakt, wo Personal fehlt, was den Inhaber Zeit kostet. Ein Baustein davon ist unser eigenes Werkzeug HireFlow für strukturiertes Hiring: Bewerber führen ein kurzes KI-Erstinterview per Link, der Betrieb spricht nur noch mit denen, die passen. Altoris als Rahmen, HireFlow als konkretes Beispiel.',
    deepcheck: 'Altoris Deep Check: In 5 bis 10 Tagen KI-geführte Interviews mit Führung und Schlüsselpersonen, übergreifende Auswertung über People, Processes und Tech, Abschluss-Workshop mit klaren Befunden und Prioritäten. Danach auf Wunsch gemeinsame Umsetzung. Nicht für akute Krisen. HireFlow NICHT erwähnen.',
  },
  style: 'Wie ein Unternehmer, der einem anderen schreibt: konkret, kurz, keine Beraterwörter, keine Superlative.',
  address: 'du', personal: true, pauseSeconds: 8,
}

export type AgentConfig = {
  first_message: { pitch: string; style: string; examples: string; address: 'auto' | 'Sie' | 'du'; autoDraft: boolean; offer: string; link: string; agency: AgencyConfig; playbooks: Playbook[]; baseText: string; useBaseText: boolean; baseTexts: Record<SegmentKey, string>; industries: IndustryBlock[] }
  letter: LetterConfig
  sequence: { steps: SequenceStep[] }
  follow_up_guard: { days: number }
  mail_campaign: MailCampaignConfig
}

export type AgentKey = keyof AgentConfig

// Areas like on the tasks page; a new agent only needs its area here
export type AgentArea = 'akquise' | 'sales' | 'operations'
export const AGENT_AREAS: { key: AgentArea; label: string; hint: string }[] = [
  { key: 'akquise', label: 'Akquise', hint: 'Neue Firmen ansprechen: Erstnachricht, Brief, Abfolge bis zur ersten Antwort.' },
  { key: 'sales', label: 'Sales', hint: 'Laufende Leads und Deals am Leben halten.' },
  { key: 'operations', label: 'Operations', hint: 'Interne Routinen: Daten pflegen, Berichte, Aufräumen.' },
]

export const AGENTS: { key: AgentKey; area: AgentArea; kind: 'agent' | 'workflow'; label: string; description: string; when: string }[] = [
  {
    key: 'first_message', area: 'akquise', kind: 'agent', label: 'Erstnachricht',
    description: 'Recherchiert Firma und Kontakt (Website, offene Stellen, Signale) und schreibt eine Vernetzungsnotiz und eine erste LinkedIn-Nachricht. Entwürfe landen in den Freigaben – verschickt wird nichts automatisch.',
    when: 'Neuer Lead aus LinkedIn oder Heiße Firmen · täglich für Leads in Ansprache ohne Entwurf',
  },
  {
    key: 'letter', area: 'akquise', kind: 'agent', label: 'Brief',
    description: 'Füllt eure Brief-Vorlage für eine Firma aus: Anschrift aus dem Impressum, Ansprechpartner aus der Geschäftsführung und ein Absatz zum konkreten Anlass. Ergebnis ist ein druckfertiger Brief (DIN 5008) zum Prüfen.',
    when: 'Schritt „Brief“ in der Akquise-Abfolge · auf Knopfdruck bei einer Company',
  },
  {
    key: 'sequence', area: 'akquise', kind: 'workflow', label: 'Akquise-Abfolge',
    description: 'Legt für neue Leads Schritt für Schritt Aufgaben an: Ansprechpartner finden und vernetzen, Nachricht, Anruf, Brief, nachfassen. Der nächste Schritt kommt, sobald der vorige erledigt ist. Stoppt automatisch bei Antwort oder wenn der Lead weiterrückt.',
    when: 'Neuer Lead in „Ansprache“ · Aufgabe erledigt · täglich',
  },
  {
    key: 'mail_campaign', area: 'akquise', kind: 'agent', label: 'E-Mail-Kampagnen',
    description: 'Schreibt aus einem kurzen Briefing eine E-Mail-Vorlage für eine Liste aus „Lokale Firmen“ und passt sie pro Firma an: Anrede (Vorname aus dem Impressum), Art des Betriebs, Ort und ein persönlicher erster Satz von der Website. Gesendet wird erst nach deiner Freigabe, von deinem Postfach, eine Mail nach der anderen. Antworten werden erkannt, „Abmelden“ sperrt die Firma.',
    when: 'Auf Knopfdruck in „Lokale Firmen“ · „Jetzt ausführen“ gleicht Antworten ab',
  },
  {
    key: 'follow_up_guard', area: 'sales', kind: 'workflow', label: 'Follow-up-Wächter',
    description: 'Findet offene Leads und Deals ohne Aktivität und ohne offene Aufgabe und legt dem Zuständigen eine Nachfass-Aufgabe an.',
    when: 'Täglich morgens',
  },
]

export const DEFAULTS: AgentConfig = {
  first_message: { pitch: DEFAULT_PITCH, style: DEFAULT_STYLE, examples: DEFAULT_EXAMPLES, address: 'auto', autoDraft: true, offer: DEFAULT_OFFER, link: DEFAULT_LINK, agency: { pitch: AGENCY_PITCH, examples: AGENCY_EXAMPLES, link: DEFAULT_LINK }, playbooks: DEFAULT_PLAYBOOKS, baseText: '', useBaseText: true, baseTexts: DEFAULT_BASE_TEXTS, industries: DEFAULT_INDUSTRIES },
  letter: { sender: 'HireFlow\nStraße Hausnummer\nPLZ Ort', subject: 'Ihre offenen Stellen – eine Idee für {{firma}}', template: DEFAULT_LETTER, closing: 'Mit freundlichen Grüßen', signer: '', signerTitle: '', contact: '' },
  sequence: { steps: DEFAULT_STEPS },
  follow_up_guard: { days: 7 },
  mail_campaign: DEFAULT_MAIL_CAMPAIGN,
}

export type AgentSettings = { [K in AgentKey]: { enabled: boolean; config: AgentConfig[K] } }

export async function loadSettings(supabase: any, projectId: string): Promise<AgentSettings> {
  const { data } = await supabase.from('automation_settings').select('agent_key, enabled, config').eq('project_id', projectId)
  const out = {} as AgentSettings
  for (const a of AGENTS) {
    const row = (data || []).find((r: any) => r.agent_key === a.key)
    ;(out as any)[a.key] = { enabled: row ? row.enabled : true, config: { ...DEFAULTS[a.key], ...(row?.config || {}) } }
  }
  out.first_message.config.agency = { ...DEFAULTS.first_message.agency, ...(out.first_message.config.agency || {}) }
  out.first_message.config.playbooks = mergePlaybooks(out.first_message.config.playbooks)
  out.first_message.config.baseTexts = mergeBaseTexts(out.first_message.config.baseTexts, out.first_message.config.baseText)
  out.first_message.config.industries = mergeIndustries(out.first_message.config.industries)
  out.mail_campaign.config.offers = { ...DEFAULT_MAIL_CAMPAIGN.offers, ...(out.mail_campaign.config.offers || {}) }
  const steps = out.sequence.config.steps
  if (!Array.isArray(steps) || !steps.length) out.sequence.config.steps = DEFAULT_STEPS
  return out
}

// ---------- run log ----------

export async function startRun(supabase: any, projectId: string, key: AgentKey, trigger: 'manual' | 'cron' | 'event') {
  const { data } = await supabase.from('automation_runs').insert({ project_id: projectId, agent_key: key, trigger }).select('id').single()
  return (data?.id as string) ?? null
}

export async function finishRun(supabase: any, runId: string | null, r: { status?: 'ok' | 'error' | 'skipped'; items?: number; summary?: string; error?: string; costUsd?: number }) {
  if (!runId) return
  await supabase.from('automation_runs').update({
    status: r.status ?? (r.error ? 'error' : 'ok'), items: r.items ?? 0, summary: r.summary ?? null,
    error: r.error ?? null, cost_usd: Math.round((r.costUsd ?? 0) * 100000) / 100000, finished_at: new Date().toISOString(),
  }).eq('id', runId)
}
