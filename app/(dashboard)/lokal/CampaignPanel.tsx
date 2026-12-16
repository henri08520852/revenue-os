'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Loader2, Mail, Pause, Send, Sparkles, Trash2, X } from 'lucide-react'
import { startCampaign, saveCampaign, redraftCampaign, deleteCampaign, sendNext, listRecipients, writePersonal, removeRecipient, readRecipientSites, type Campaign, type Recipient } from './campaign'
import { render, PLACEHOLDERS, CAMPAIGN_OPTIONS, DEFAULT_SETTINGS, type CampaignFirm, type CampaignSettings } from '@/lib/outreach/mailRender'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, Select } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'

// address, personal sentence and pause between two mails come from the agent settings (Agents → E-Mail-Kampagnen)
export type CampaignDefaults = { address: 'du' | 'sie'; personal: boolean; pauseSeconds: number }

function summary(firms: CampaignFirm[]) {
  const top = (key: (f: CampaignFirm) => string | null) => {
    const m = new Map<string, number>()
    for (const f of firms) { const k = key(f); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k)
  }
  const b = top(f => f.branch), c = top(f => f.city)
  return `${firms.length} lokale Betriebe${b.length ? `, vor allem ${b.join(', ')}` : ''}${c.length ? ` in ${c.join(', ')}` : ''}. Kleine, meist inhabergeführte Betriebe.`
}

export default function CampaignPanel({ firms, search, campaigns, defaults, onClose }: {
  firms: CampaignFirm[]; search: string | null; campaigns: Campaign[]; defaults: CampaignDefaults; onClose: () => void
}) {
  const router = useRouter()
  const [openId, setOpenId] = useState<string | null>(null)
  const [name, setName] = useState(search ?? `Kampagne ${new Date().toLocaleDateString('de-DE')}`)
  const [briefing, setBriefing] = useState(() => summary(firms))
  const [address, setAddress] = useState<'du' | 'sie'>(defaults.address)
  const [settings, setSettings] = useState<CampaignSettings>({ ...DEFAULT_SETTINGS, personal: defaults.personal })
  // HireFlow trial makes no sense when pitching Altoris consulting
  const set = <K extends keyof CampaignSettings>(k: K, v: CampaignSettings[K]) => setSettings(s => {
    const n = { ...s, [k]: v }
    if ((n.offer === 'altoris' || n.offer === 'deepcheck') && n.goal === 'trial') n.goal = 'call'
    return n
  })
  const [creating, startCreate] = useTransition()
  const open = campaigns.find(c => c.id === openId) ?? null

  function create() {
    startCreate(async () => {
      const r = await startCampaign({ ids: firms.map(f => f.id), name, search, briefing, address, settings })
      if (r.error) { toast.error(r.error); return }
      toast.success(`Entwurf steht: ${r.recipients} Empfänger${r.left ? `, ${r.left} schon angeschrieben oder abgemeldet` : ''}`)
      setOpenId(r.id!)
      router.refresh()
    })
  }

  return (
    <div className="mb-6 rounded-lg border border-border bg-card p-4 shadow-card">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-[15px] font-semibold"><Mail className="size-4" />E-Mail-Kampagnen</h2>
        <Button size="sm" variant="ghost" onClick={onClose}><X /></Button>
      </div>

      {campaigns.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {campaigns.map(c => (
            <button key={c.id} onClick={() => setOpenId(c.id === openId ? null : c.id)}
              className={cn('rounded-md border px-2.5 py-1.5 text-left text-[12.5px] transition-colors', c.id === openId ? 'border-brand bg-blue-50' : 'border-border hover:bg-accent')}>
              <span className="font-medium">{c.name}</span>
              <span className="ml-2 text-muted-foreground">{c.counts.sent} gesendet · {c.counts.replied} Antworten · {c.counts.queued} offen{c.counts.failed ? ` · ${c.counts.failed} Fehler` : ''}</span>
            </button>
          ))}
          <button onClick={() => setOpenId(null)} className={cn('rounded-md border border-dashed px-2.5 py-1.5 text-[12.5px]', !openId ? 'border-brand text-brand' : 'border-border text-muted-foreground hover:bg-accent')}>+ Neue Kampagne</button>
        </div>
      )}

      {!open ? (
        <div className="space-y-3">
          <p className="text-[13px] text-muted-foreground">
            {firms.length} Firmen aus der aktuellen Liste haben eine E-Mail-Adresse{firms.length ? '' : ' und stecken nicht schon in einer offenen Kampagne. Firmen aus einer noch nicht gesendeten Kampagne werden wieder frei, wenn du die Kampagne oben öffnest und löschst'}. Beschreib kurz, wer das ist und was du willst. Daraus entsteht eine Vorlage, die pro Firma automatisch Anrede, Firmenname, Ort und Art des Betriebs einsetzt.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Input value={name} onChange={e => setName(e.target.value)} placeholder="Name der Kampagne" className="w-[280px]" />
            <div className="inline-flex rounded-md border border-border bg-muted p-0.5 text-[13px]">
              {(['du', 'sie'] as const).map(a => (
                <button key={a} onClick={() => setAddress(a)} className={cn('rounded px-3 py-1', address === a ? 'bg-card shadow-sm' : 'text-muted-foreground')}>{a === 'du' ? 'Du' : 'Sie'}</button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {([['offer', 'Angebot'], ['goal', 'Ziel'], ['tone', 'Ton'], ['length', 'Länge']] as const).map(([k, label]) => (
              <label key={k} className="text-[12px] text-muted-foreground">{label}
                <Select value={settings[k]} onChange={e => set(k, e.target.value as any)} className="mt-1 w-full text-[13px] text-foreground">
                  {Object.entries(CAMPAIGN_OPTIONS[k]).filter(([v]) => !(k === 'goal' && v === 'trial' && (settings.offer === 'altoris' || settings.offer === 'deepcheck'))).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </Select>
              </label>
            ))}
          </div>
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" checked={settings.personal} onChange={e => set('personal', e.target.checked)} className="mt-0.5" />
            <span>Persönlicher erster Satz pro Firma <span className="text-muted-foreground">(liest kurz die Website und schreibt einen Satz zu genau dieser Firma; Anrede mit Vornamen, wenn das Impressum den Chef nennt)</span></span>
          </label>
          <Textarea value={briefing} onChange={e => setBriefing(e.target.value)} rows={4} placeholder="Freitext: wer, wo, welches Problem, was willst du erreichen" />
          <Button onClick={create} disabled={creating || !firms.length || !briefing.trim()}>
            {creating ? <Loader2 className="animate-spin" /> : <Sparkles />}{creating ? 'Schreibt Vorlage …' : `Vorlage für ${firms.length} Firmen schreiben`}
          </Button>
        </div>
      ) : (
        <CampaignEditor key={open.id} c={open} pauseMs={Math.max(3, defaults.pauseSeconds) * 1000} onDeleted={() => setOpenId(null)} />
      )}
    </div>
  )
}

function CampaignEditor({ c, pauseMs: PAUSE_MS, onDeleted }: { c: Campaign; pauseMs: number; onDeleted: () => void }) {
  const router = useRouter()
  const [subject, setSubject] = useState(c.subject ?? '')
  const [body, setBody] = useState(c.body ?? '')
  const [confirm, setConfirm] = useState(false)
  const [sending, setSending] = useState(false)
  const [progress, setProgress] = useState<{ sent: number; failed: number; left: number }>({ sent: 0, failed: 0, left: c.counts.queued })
  const stop = useRef(false)
  const dirty = subject !== (c.subject ?? '') || body !== (c.body ?? '')
  const opts = { address: c.address, kindLabels: c.kind_labels || {} }
  const samples = c.preview ?? []
  // clickable recipient list: preview any firm, write its opening on demand, take it out
  const [recips, setRecips] = useState<Recipient[] | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set())
  const busy = !!picked && busyIds.has(picked)
  const [errs, setErrs] = useState<Record<string, string>>({})
  useEffect(() => { listRecipients(c.id).then(r => r.recipients && setRecips(r.recipients)) }, [c.id, c.counts.queued, c.body])
  const sel = recips?.find(r => r.id === picked) ?? null
  async function writeOne(id: string, quiet = false) {
    setBusyIds(s => new Set(s).add(id))
    const r = await writePersonal(c.id, id)
    setBusyIds(s => { const n = new Set(s); n.delete(id); return n })
    if (r.error) {
      setErrs(m => ({ ...m, [id]: r.error! }))
      if (r.managers) setRecips(list => list?.map(x => x.id === id ? { ...x, managers: r.managers } : x) ?? null)
      if (!quiet) toast.error(r.error)
      return
    }
    setErrs(m => { const n = { ...m }; delete n[id]; return n })
    setRecips(list => list?.map(x => x.id === id ? { ...x, personal: r.personal ?? null, managers: r.managers ?? x.managers } : x) ?? null)
  }
  // openings are written in the browser one request each (no 60 s limit problem): the first two right away,
  // a picked firm on click, all of them with one button
  const wantsPersonal = !!c.settings?.personal && /\{\{\s*satz\s*\}\}/i.test(body)
  const missing = (recips || []).filter(r => r.status === 'queued' && !r.personal)
  const started = useRef(false)
  useEffect(() => {
    if (!recips || started.current || !wantsPersonal) return
    started.current = true
    for (const r of missing.slice(0, 2)) writeOne(r.id, true)
  }, [recips]) // eslint-disable-line react-hooks/exhaustive-deps
  function pick(id: string) {
    const next = id === picked ? null : id
    setPicked(next)
    const r = recips?.find(x => x.id === next)
    if (r && wantsPersonal && r.status === 'queued' && !r.personal && !busyIds.has(r.id)) writeOne(r.id, true)
  }
  const shown = recips ? recips.filter(r => r.status === 'queued').slice(0, 2) : samples
  const [writingAll, setWritingAll] = useState(false)
  async function writeAll() {
    setWritingAll(true)
    const queue = [...missing]
    await Promise.all(Array.from({ length: 3 }, async () => { while (queue.length) await writeOne(queue.shift()!.id, true) }))
    setWritingAll(false)
  }
  const unread = (recips || []).filter(r => r.status === 'queued' && r.website && !r.read).length
  const [reading, setReading] = useState(false)
  async function readSites() {
    setReading(true)
    let total = 0, found = 0
    for (let i = 0; i < 6; i++) { // ~40 s per round, stop when all are read
      const r = await readRecipientSites(c.id)
      if (r.error) { toast.error(r.error); break }
      total += r.read ?? 0; found += r.found ?? 0
      if (!r.left || !r.read) break
    }
    setReading(false)
    toast.success(`${total} Impressen gelesen, ${found} mit Geschäftsführung`)
    const l = await listRecipients(c.id)
    if (l.recipients) setRecips(l.recipients)
    router.refresh()
  }
  async function dropOne(id: string) {
    const r = await removeRecipient(c.id, id)
    if (r.error) { toast.error(r.error); return }
    setRecips(list => list?.map(x => x.id === id ? { ...x, status: 'skipped' } : x) ?? null)
    setPicked(null)
    router.refresh()
  }
  useEffect(() => () => { stop.current = true }, [])

  const [re, setRe] = useState<CampaignSettings>({ ...DEFAULT_SETTINGS, ...(c.settings || {}) })
  const [reBrief, setReBrief] = useState(c.briefing ?? '')
  const [redrafting, setRedrafting] = useState(false)
  async function redraft() {
    setRedrafting(true)
    const r = await redraftCampaign(c.id, re, reBrief)
    setRedrafting(false)
    if (r.error) { toast.error(r.error); return }
    toast.success('Neue Vorlage steht')
    router.refresh()
  }

  const [del, setDel] = useState(false)
  async function remove() {
    const r = await deleteCampaign(c.id)
    if (r.error) { toast.error(r.error); return }
    toast.success(c.counts.sent || c.counts.replied ? 'Kampagne archiviert, offene Mails gestoppt' : 'Kampagne gelöscht, Firmen sind wieder frei')
    onDeleted()
    router.refresh()
  }

  async function save() {
    const r = await saveCampaign(c.id, { subject, body })
    if (r.error) toast.error(r.error)
    else router.refresh()
  }

  async function send() {
    setConfirm(false)
    if (dirty) await save()
    stop.current = false
    setSending(true)
    let left = c.counts.queued, sent = 0, failed = 0
    while (left > 0 && !stop.current) {
      const r = await sendNext(c.id)
      if (r.sent) sent++
      if (r.failed) { failed++; toast.error(r.failed) }
      left = r.left
      setProgress({ sent, failed, left })
      if (r.error) { toast.error(r.error, r.reconnect ? { action: { label: 'Einstellungen', onClick: () => router.push('/settings') } } : undefined); break }
      if (left > 0 && !stop.current) await new Promise(res => setTimeout(res, PAUSE_MS))
    }
    setSending(false)
    if (sent) toast.success(`${sent} E-Mails gesendet${left ? `, ${left} noch offen` : ''}`)
    router.refresh()
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2">
        <div className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
          <Badge tone={c.status === 'done' ? 'success' : c.status === 'sending' ? 'warning' : 'neutral'}>{c.status === 'done' ? 'fertig' : c.status === 'sending' ? 'läuft' : 'Entwurf'}</Badge>
          {c.counts.sent} gesendet · {c.counts.replied} Antworten · {c.counts.queued} offen{c.counts.failed ? ` · ${c.counts.failed} Fehler` : ''} · {c.address === 'du' ? 'Du' : 'Sie'}{c.settings?.offer ? ` · ${CAMPAIGN_OPTIONS.offer[c.settings.offer]}` : ''}
        </div>
        {!sending && (del ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-red-200 bg-red-50 p-2 text-[12.5px] text-red-900">
            <span>{c.counts.sent || c.counts.replied ? `${c.counts.queued} offene Mails werden gestoppt, die Kampagne wird archiviert. Gesendete bleiben im Verlauf.` : `Kampagne löschen? Die ${c.counts.queued} Firmen sind danach wieder für eine neue Kampagne frei.`}</span>
            <Button size="sm" variant="outline" onClick={remove}><Trash2 />{c.counts.sent || c.counts.replied ? 'Archivieren' : 'Löschen'}</Button>
            <Button size="sm" variant="ghost" onClick={() => setDel(false)}>Abbrechen</Button>
          </div>
        ) : (
          <button onClick={() => setDel(true)} className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-red-700"><Trash2 className="size-3.5" />Kampagne löschen</button>
        ))}
        <Input value={subject} onChange={e => setSubject(e.target.value)} onBlur={() => dirty && save()} placeholder="Betreff" disabled={sending} />
        <Textarea value={body} onChange={e => setBody(e.target.value)} onBlur={() => dirty && save()} rows={14} className="font-mono text-[12.5px]" disabled={sending} />
        <p className="text-[11.5px] text-muted-foreground">Platzhalter: {PLACEHOLDERS.join(' ')}</p>
        {c.counts.queued > 0 && !sending && (
          <details className="rounded-md border border-border p-2 text-[12.5px]">
            <summary className="cursor-pointer text-muted-foreground">Angebot, Ziel oder Briefing ändern und Vorlage neu schreiben</summary>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([['offer', 'Angebot'], ['goal', 'Ziel'], ['tone', 'Ton'], ['length', 'Länge']] as const).map(([k, label]) => (
                <label key={k} className="text-[12px] text-muted-foreground">{label}
                  <Select value={re[k]} onChange={e => setRe(s => { const n = { ...s, [k]: e.target.value } as CampaignSettings; if ((n.offer === 'altoris' || n.offer === 'deepcheck') && n.goal === 'trial') n.goal = 'call'; return n })} className="mt-1 w-full text-[13px] text-foreground">
                    {Object.entries(CAMPAIGN_OPTIONS[k]).filter(([v]) => !(k === 'goal' && v === 'trial' && (re.offer === 'altoris' || re.offer === 'deepcheck'))).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </Select>
                </label>
              ))}
            </div>
            <Textarea value={reBrief} onChange={e => setReBrief(e.target.value)} rows={3} className="mt-2" placeholder="Briefing" />
            <Button size="sm" className="mt-2" onClick={redraft} disabled={redrafting}>{redrafting ? <Loader2 className="animate-spin" /> : <Sparkles />}{redrafting ? 'Schreibt …' : 'Vorlage neu schreiben'}</Button>
            <p className="mt-1 text-[11.5px] text-muted-foreground">Ersetzt Betreff und Text oben. Gilt nur für noch nicht gesendete Mails.</p>
          </details>
        )}
      </div>
      <div className="space-y-3">
        {recips && recips.length > 0 && (
          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2">
              <p className="text-[12.5px] font-medium">Empfänger ({recips.length}) <span className="font-normal text-muted-foreground">· anklicken für die Vorschau</span></p>
              {wantsPersonal && missing.length > 0 && !sending && (
                <Button size="sm" variant="outline" className="ml-auto h-7 text-[12px]" onClick={writeAll} disabled={writingAll}>
                  {writingAll ? <Loader2 className="animate-spin" /> : <Sparkles />}{writingAll ? `Schreibt Einstiege … (${missing.length} offen)` : `Alle ${missing.length} Einstiege schreiben`}
                </Button>
              )}
              {unread > 0 && !sending && (
                <Button size="sm" variant="outline" className="h-7 text-[12px]" onClick={readSites} disabled={reading}>
                  {reading ? <Loader2 className="animate-spin" /> : <Sparkles />}{reading ? 'Liest Impressen …' : `Ansprechpartner aus ${unread} Impressen holen`}
                </Button>
              )}
            </div>
            <div className="max-h-48 overflow-y-auto rounded-md border border-border">
              {recips.map(r => (
                <button key={r.id} onClick={() => pick(r.id)}
                  className={cn('flex w-full items-center gap-2 border-b border-border px-2.5 py-1.5 text-left text-[12.5px] last:border-0 hover:bg-accent', r.id === picked && 'bg-blue-50')}>
                  <span className={cn('size-1.5 shrink-0 rounded-full', r.status === 'queued' ? 'bg-amber-400' : r.status === 'sent' || r.status === 'replied' ? 'bg-emerald-500' : 'bg-zinc-300')} />
                  <span className={cn('truncate', r.status === 'skipped' && 'text-muted-foreground line-through')}>{r.name}</span>
                  {!!r.managers?.length && <span className="truncate text-[11px] text-muted-foreground">· {r.managers.slice(0, 2).join(', ')}</span>}
                  <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{r.status === 'queued' ? (busyIds.has(r.id) ? 'schreibt …' : errs[r.id] ? 'Fehler' : r.personal ? 'Einstieg fertig' : r.website ? '' : 'ohne Website') : r.status === 'sent' ? 'gesendet' : r.status === 'replied' ? 'geantwortet' : r.status === 'skipped' ? 'raus' : 'Fehler'}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        <p className="text-[12.5px] font-medium">Vorschau{sel ? `: ${sel.name}` : ''}</p>
        {sel ? (
          <div className="rounded-md border border-brand/40 bg-muted/40 p-3 text-[12.5px]">
            <p className="text-muted-foreground">An: {sel.email}{sel.website && <> · <a href={sel.website} target="_blank" rel="noreferrer" className="underline">Website</a></>}</p>
            <p className="font-medium">{render(subject, sel, opts)}</p>
            <p className="mt-2 whitespace-pre-wrap">{render(body, sel, opts)}</p>
            {wantsPersonal && !sel.personal && <p className="mt-1 text-[11.5px] text-muted-foreground">{busy ? 'Persönlicher Einstieg wird geschrieben …' : errs[sel.id] ? `Fehler: ${errs[sel.id]}` : 'Noch ohne persönlichen Einstieg.'}</p>}
            {sel.status === 'queued' && (
              <div className="mt-2 flex flex-wrap gap-2">
                {c.settings?.personal && (
                  <Button size="sm" variant="outline" onClick={() => writeOne(sel.id)} disabled={busy}>
                    {busy ? <Loader2 className="animate-spin" /> : <Sparkles />}{sel.personal ? 'Einstieg neu schreiben' : 'Einstieg jetzt schreiben'}
                  </Button>
                )}
                <Button size="sm" variant="ghost" onClick={() => dropOne(sel.id)}><X />Nicht anschreiben</Button>
              </div>
            )}
          </div>
        ) : shown.length ? shown.map(f => (
          <div key={f.id} className="rounded-md border border-border bg-muted/40 p-3 text-[12.5px]">
            <p className="text-muted-foreground">An: {f.email}</p>
            <p className="font-medium">{render(subject, f, opts)}</p>
            <p className="mt-2 whitespace-pre-wrap">{render(body, f, opts)}</p>
            {wantsPersonal && !f.personal && <p className="mt-1 text-[11.5px] text-muted-foreground">{busyIds.has(f.id) ? 'Persönlicher Einstieg wird geschrieben …' : errs[f.id] ? `Fehler: ${errs[f.id]}` : 'Persönlicher Einstieg fehlt noch (wird spätestens beim Senden geschrieben).'}</p>}
          </div>
        )) : <p className="text-[12.5px] text-muted-foreground">Keine offenen Empfänger mehr.</p>}

        {sending ? (
          <div className="flex items-center gap-3">
            <Loader2 className="size-4 animate-spin" />
            <span className="text-[13px]">{progress.sent} gesendet, {progress.left} offen{progress.failed ? `, ${progress.failed} Fehler` : ''}. Seite offen lassen.</span>
            <Button size="sm" variant="outline" onClick={() => { stop.current = true }}><Pause />Anhalten</Button>
          </div>
        ) : c.counts.queued > 0 && (
          confirm ? (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-900">
              <span>{c.counts.queued} E-Mails gehen von deinem Postfach raus, eine alle {PAUSE_MS / 1000} Sekunden (etwa {Math.ceil(c.counts.queued * PAUSE_MS / 60000)} Min.). Das lässt sich nicht zurückholen.</span>
              <Button size="sm" onClick={send}><Send />Jetzt senden</Button>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(false)}>Abbrechen</Button>
            </div>
          ) : (
            <Button onClick={() => setConfirm(true)} disabled={!subject.trim() || !body.trim()}><Send />An {c.counts.queued} Firmen senden</Button>
          )
        )}
      </div>
    </div>
  )
}
