'use client'

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { Briefcase, Download, Flame, Globe, Loader2, Mail, MapPin, Phone, Search, X } from 'lucide-react'
import { saveLocal, readWebsites } from './actions'
import { optOut, type Campaign } from './campaign'
import CampaignPanel, { type CampaignDefaults } from './CampaignPanel'
import { rejectCandidate, takeCandidate } from '../candidates/actions'
import { OSM_CATEGORIES, categoryLabel, findArea, searchOsm, type OsmCategory } from '@/lib/discovery/osm'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input, Select } from '@/components/ui/input'

type Imp = { website: string | null; domain: string | null; managers: string[]; email: string | null; phone: string | null; employees: number | null; address?: { street: string; zip: string; city: string } | null; note?: string } | null
export type LocalFirm = { id: string; name: string; category: string | null; search: string | null; kind: string | null; imp: Imp; websiteRead: boolean; hiring: boolean; optOut: boolean; mailed: { status: string; at: string | null; reply?: string | null } | null }

const PAGE = 100

export default function LocalFirms({ firms, campaigns, defaults }: { firms: LocalFirm[]; campaigns: Campaign[]; defaults: CampaignDefaults }) {
  const router = useRouter()
  const [region, setRegion] = useState('')
  const [category, setCategory] = useState<OsmCategory>('alle')
  const [term, setTerm] = useState('')
  const [city, setCity] = useState('all')
  const [branch, setBranch] = useState('all')
  const [searching, startSearch] = useTransition()
  const [reading, startReading] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const [gone, setGone] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('all')
  const [contact, setContact] = useState('all')
  const [text, setText] = useState('')
  const [shown, setShown] = useState(PAGE)
  const [panel, setPanel] = useState(false)

  const searches = useMemo(() => {
    const m = new Map<string, number>()
    for (const f of firms) if (f.search) m.set(f.search, (m.get(f.search) ?? 0) + 1)
    return Array.from(m.entries())
  }, [firms])
  const count = (key: (f: LocalFirm) => string | null | undefined) => {
    const m = new Map<string, number>()
    for (const f of firms) { const k = key(f); if (k) m.set(k, (m.get(k) ?? 0) + 1) }
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'))
  }
  const cities = useMemo(() => count(f => f.imp?.address?.city?.trim()), [firms])
  const branches = useMemo(() => count(f => f.category), [firms])

  const list = useMemo(() => firms.filter(f => !gone.has(f.id))
    .filter(f => search === 'all' || f.search === search)
    .filter(f => city === 'all' || f.imp?.address?.city?.trim() === city)
    .filter(f => branch === 'all' || f.category === branch)
    .filter(f => contact === 'all' || (contact === 'email' ? !!f.imp?.email : contact === 'phone' ? !!f.imp?.phone : contact === 'website' ? !!f.imp?.website : contact === 'hiring' ? f.hiring : contact === 'fresh' ? !f.mailed || f.mailed.status === 'skipped' || f.mailed.status === 'failed' : contact === 'mailed' ? f.mailed?.status === 'sent' || f.mailed?.status === 'replied' : contact === 'replied' ? f.mailed?.status === 'replied' : contact === 'noemail' ? !f.imp?.email : !f.imp?.website))
    .filter(f => !text || `${f.name} ${f.kind ?? ''} ${f.imp?.address?.city ?? ''}`.toLowerCase().includes(text.toLowerCase()))
    // Hiring right now first, then the ones we can reach
    .sort((a, b) => Number(b.hiring) - Number(a.hiring) || Number(!!b.imp?.email) - Number(!!a.imp?.email) || Number(!!b.imp?.phone) - Number(!!a.imp?.phone) || a.name.localeCompare(b.name, 'de')),
  [firms, gone, search, city, branch, contact, text])

  const withEmail = list.filter(f => f.imp?.email).length
  const mailable = list.filter(f => f.imp?.email && !f.optOut && f.mailed?.status !== 'sent' && f.mailed?.status !== 'queued' && f.mailed?.status !== 'replied')
    .map(f => ({ id: f.id, name: f.name, email: f.imp!.email!, city: f.imp?.address?.city?.trim() || null, branch: f.category, kind: f.kind, managers: f.imp?.managers ?? [] }))
  const toRead = list.filter(f => f.imp?.website && !f.imp?.email && !f.websiteRead).slice(0, 24)

  function runSearch() {
    startSearch(async () => {
      try {
        const area = await findArea(region.trim())
        if (!area) { toast.error(`„${region}“ nicht gefunden – Stadt oder Landkreis eingeben, z. B. „Bielefeld“ oder „Kreis Gütersloh“`); return }
        const found = await searchOsm(area.areaId, category, term)
        const r = await saveLocal(region, category, term, area.label, found)
        if (r.error) { toast.error(r.error); return }
        toast.success(`${found.length} Firmen gefunden, ${r.added} neu – ${area.label.split(',')[0]}`)
        setSearch(`${categoryLabel(category, term)} · ${region.trim()}`)
        router.refresh()
      } catch (e: any) {
        toast.error(e?.message || 'Fehler bei OpenStreetMap')
      }
    })
  }

  function readMissing() {
    startReading(async () => {
      const r = await readWebsites(toRead.map(f => f.id))
      if (r.error) { toast.error(r.error); return }
      toast.success(`${r.read} Websites gelesen, ${r.emails} neue E-Mails`)
      router.refresh()
    })
  }

  async function decide(f: LocalFirm, what: 'lead' | 'company' | 'reject') {
    setBusy(f.id)
    const r = what === 'reject' ? await rejectCandidate(f.id) : await takeCandidate(f.id, what === 'lead')
    setBusy(null)
    if (r.error) { toast.error(r.error); return }
    setGone(s => new Set(s).add(f.id))
    if (what !== 'reject') toast.success(what === 'lead' ? `${f.name} ist jetzt ein Lead` : `${f.name} ist im CRM`, r.href ? { action: { label: 'Öffnen', onClick: () => router.push(r.href!) } } : undefined)
  }

  function exportCsv() {
    const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`
    const head = ['Firma', 'Branche', 'Art', 'E-Mail', 'Telefon', 'Website', 'Straße', 'PLZ', 'Ort', 'Geschäftsführung', 'Sucht Personal', 'Suche', 'Angeschrieben']
    const rows = list.map(f => [f.name, f.category, f.kind, f.imp?.email, f.imp?.phone, f.imp?.website, f.imp?.address?.street, f.imp?.address?.zip, f.imp?.address?.city, f.imp?.managers?.join(', '), f.hiring ? 'ja' : '', f.search, f.mailed?.status === 'replied' ? 'geantwortet' : f.mailed?.status === 'sent' ? (f.mailed.at || 'ja') : ''].map(esc).join(';'))
    const blob = new Blob(['﻿' + [head.join(';'), ...rows].join('\n')], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `lokale-firmen-${new Date().toISOString().slice(0, 10)}.csv`
    a.click()
  }

  return (
    <div className="mx-auto max-w-[1000px] px-8 py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight">Lokale Firmen</h1>
        <p className="mt-1 max-w-[640px] text-sm text-muted-foreground">
          Betriebe aus OpenStreetMap nach Region und Branche, auch solche ohne LinkedIn und mit wenig Online-Präsenz. Filialen großer Ketten sind ausgefiltert.
          Firmen, die gerade Stellen ausschreiben, stehen oben.
        </p>
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3 shadow-card">
        <Input value={region} onChange={e => setRegion(e.target.value)} onKeyDown={e => e.key === 'Enter' && region.trim() && runSearch()}
          placeholder="Stadt oder Landkreis, z. B. Bielefeld" className="w-[260px]" />
        <Select value={category} onChange={e => setCategory(e.target.value as OsmCategory)}>
          <option value="alle">Alle Branchen</option>
          {Object.entries(OSM_CATEGORIES).filter(([k]) => k !== 'alle').map(([k, c]) => <option key={k} value={k}>{c.label}</option>)}
          <option value="frei">Freitext …</option>
        </Select>
        {category === 'frei' && (
          <Input value={term} onChange={e => setTerm(e.target.value)} onKeyDown={e => e.key === 'Enter' && region.trim() && term.trim() && runSearch()}
            placeholder="z. B. Bäckerei, Tischler, Zahntechnik" className="w-[220px]" />
        )}
        <Button onClick={runSearch} disabled={searching || !region.trim() || (category === 'frei' && !term.trim())}>
          {searching ? <Loader2 className="animate-spin" /> : <Search />}{searching ? 'Sucht … (große Städte bis 1 Min.)' : 'Firmen suchen'}
        </Button>
        <span className="text-[12px] text-muted-foreground">Daten © OpenStreetMap-Mitwirkende (ODbL)</span>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Select value={search} onChange={e => { setSearch(e.target.value); setShown(PAGE) }} className="h-8 text-[13px]">
          <option value="all">Alle Suchen ({firms.length - gone.size})</option>
          {searches.map(([s, n]) => <option key={s} value={s}>{s} ({n})</option>)}
        </Select>
        {cities.length > 1 && (
          <Select value={city} onChange={e => { setCity(e.target.value); setShown(PAGE) }} className="h-8 max-w-[180px] text-[13px]">
            <option value="all">Alle Städte</option>
            {cities.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
          </Select>
        )}
        {branches.length > 1 && (
          <Select value={branch} onChange={e => { setBranch(e.target.value); setShown(PAGE) }} className="h-8 max-w-[200px] text-[13px]">
            <option value="all">Alle Branchen</option>
            {branches.map(([c, n]) => <option key={c} value={c}>{c} ({n})</option>)}
          </Select>
        )}
        <Select value={contact} onChange={e => { setContact(e.target.value); setShown(PAGE) }} className="h-8 text-[13px]">
          <option value="all">Alle</option>
          <option value="hiring">Sucht gerade Personal</option>
          <option value="email">Mit E-Mail</option>
          <option value="noemail">Ohne E-Mail (anrufen)</option>
          <option value="phone">Mit Telefon</option>
          <option value="website">Mit Website</option>
          <option value="offline">Ohne Website</option>
          <option value="fresh">Noch nicht angeschrieben</option>
          <option value="mailed">Angeschrieben</option>
          <option value="replied">Hat geantwortet</option>
        </Select>
        <Input value={text} onChange={e => { setText(e.target.value); setShown(PAGE) }} placeholder="Name, Art, Ort" className="h-8 w-[180px] text-[13px]" />
        <span className="text-[12.5px] text-muted-foreground">{list.length.toLocaleString('de-DE')} Firmen · {withEmail.toLocaleString('de-DE')} mit E-Mail</span>
        <div className="ml-auto flex gap-2">
          {toRead.length > 0 && (
            <Button variant="outline" size="sm" onClick={readMissing} disabled={reading} title="Liest Impressum und Kontaktseite der nächsten Firmen ohne E-Mail">
              {reading ? <Loader2 className="animate-spin" /> : <Globe />}{reading ? 'Liest …' : `E-Mails von ${toRead.length} Websites holen`}
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={exportCsv} disabled={!list.length}><Download />CSV</Button>
          <Button size="sm" onClick={() => setPanel(p => !p)}><Mail />E-Mail-Kampagne{mailable.length ? ` (${mailable.length})` : ''}</Button>
        </div>
      </div>

      {panel && <CampaignPanel firms={mailable} search={search === 'all' ? null : search} campaigns={campaigns} defaults={defaults} onClose={() => setPanel(false)} />}

      {!firms.length && (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          Noch keine lokalen Firmen. Region und Branche wählen und auf „Firmen suchen“ klicken.
        </div>
      )}

      <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card shadow-card">
        {list.slice(0, shown).map(f => (
          <div key={f.id} className="flex items-start gap-4 px-4 py-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[14px] font-semibold">{f.name}</span>
                {f.hiring && <Badge tone="warning"><Flame />sucht Personal</Badge>}
                {f.mailed?.status === 'sent' && <Badge tone="success"><Mail />angeschrieben{f.mailed.at ? ` ${new Date(f.mailed.at).toLocaleDateString('de-DE')}` : ''}</Badge>}
                {f.mailed?.status === 'queued' && <Badge tone="sky">in Kampagne</Badge>}
                {f.mailed?.status === 'replied' && <Badge tone="violet" title={f.mailed.reply ?? undefined}><Mail />hat geantwortet</Badge>}
                {f.optOut && <Badge tone="danger">abgemeldet</Badge>}
                {f.category && <Badge>{f.category}</Badge>}
                {f.kind && <span className="text-[12px] text-muted-foreground">{f.kind.replace(/_/g, ' ')}</span>}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-[12.5px] text-muted-foreground">
                {f.imp?.address && <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{[f.imp.address.street, `${f.imp.address.zip} ${f.imp.address.city}`.trim()].filter(Boolean).join(', ')}</span>}
                {f.imp?.email && <a href={`mailto:${f.imp.email}`} className="inline-flex items-center gap-1 text-foreground/80 hover:underline"><Mail className="size-3.5" />{f.imp.email}</a>}
                {f.imp?.phone && <a href={`tel:${f.imp.phone.replace(/[^\d+]/g, '')}`} className="inline-flex items-center gap-1 text-foreground/80 hover:underline"><Phone className="size-3.5" />{f.imp.phone}</a>}
                {f.imp?.website && <a href={f.imp.website} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 hover:underline"><Globe className="size-3.5" />{f.imp.domain}</a>}
                {!f.imp?.website && <span className="text-amber-700">keine Website</span>}
              </div>
              {f.mailed?.status === 'replied' && f.mailed.reply && <p className="mt-1 rounded bg-violet-50 px-2 py-1 text-[12px] text-violet-900">Antwort: {f.mailed.reply}</p>}
              {(f.imp?.managers?.length || f.imp?.employees) ? (
                <p className="mt-0.5 text-[12px] text-muted-foreground">
                  {f.imp?.managers?.length ? `Geschäftsführung: ${f.imp.managers.slice(0, 3).join(', ')}` : ''}
                  {f.imp?.managers?.length && f.imp?.employees ? ' · ' : ''}
                  {f.imp?.employees ? `${f.imp.employees.toLocaleString('de-DE')} Mitarbeitende` : ''}
                </p>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              {busy === f.id ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : (
                <>
                  <Button size="sm" variant="outline" onClick={() => decide(f, 'lead')} title="Firma ins CRM und als Lead in die Pipeline"><Briefcase />Lead</Button>
                  <Button size="sm" variant="ghost" onClick={() => decide(f, 'company')} title="Nur als Firma ins CRM">Ins CRM</Button>
                  {(f.mailed?.status === 'sent' || f.mailed?.status === 'replied') && !f.optOut && (
                    <Button size="sm" variant="ghost" title="Hat um Abmeldung gebeten: bekommt keine Kampagnen-Mails mehr"
                      onClick={async () => { const r = await optOut(f.id); if (r.error) toast.error(r.error); else { toast.success('Abgemeldet'); router.refresh() } }}>Abmelden</Button>
                  )}
                  <Button size="sm" variant="ghost" onClick={() => decide(f, 'reject')} title="Verwerfen"><X /></Button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
      {list.length > shown && (
        <div className="mt-4 text-center"><Button variant="outline" size="sm" onClick={() => setShown(n => n + PAGE)}>Weitere {Math.min(PAGE, list.length - shown)} anzeigen</Button></div>
      )}
    </div>
  )
}
