// "Ansprechpartner finden": LinkedIn search links (opened by the user – no scraping).
// The right profile is then saved with the Revenue OS LinkedIn extension.
//
// People list their employer by its brand ("DP World"), not by the register name
// ("DP World Logistics Germany B. V. & Co. KG"), so the search uses the short brand name:
// no legal forms (incl. foreign ones like B.V.), no country suffix, no generic business words.

import { coreName } from '@/lib/discovery/icp'

const COUNTRY = /\b(germany|deutschland|austria|österreich|schweiz|switzerland|suisse|dach|europe|emea|international)\b|\s(de|at|ch)\s*$/gi
const GENERIC = /\b(holding|gruppe|group|logistics?|logistik|services?|solutions?|systems?|technologies|technology|consulting|management|vertrieb(s)?gesellschaft|vertrieb|beteiligungs?|verwaltungs?|betriebs?|handels?gesellschaft|gesellschaft|niederlassung|zweigniederlassung|filiale|standort|zentrale)\b/gi

// "Kögel Trailer GmbH & Co. KG" → "Kögel Trailer", "DP World Logistics Germany B. V. & Co. KG" → "DP World"
export function searchName(company: string) {
  const core = coreName(company).replace(/\(.*?\)/g, ' ').replace(/[„“"']/g, ' ')
  const clean = (x: string) => x.replace(/\s+/g, ' ').trim()
  const noCountry = clean(core.replace(COUNTRY, ' ')) || clean(core)
  // Generic words only go when a real name is left ("Müller Logistik" stays, "DP World Logistics" → "DP World")
  const noGeneric = clean(noCountry.replace(GENERIC, ' '))
  const words = (noGeneric.split(' ').length >= 2 ? noGeneric : noCountry).split(' ').filter(Boolean)
  // Long names: the first three words carry the brand
  return words.slice(0, 3).join(' ') || company
}

const people = (keywords: string) => `https://www.linkedin.com/search/results/people/?keywords=${encodeURIComponent(keywords)}&origin=GLOBAL_SEARCH_HEADER`
const companies = (keywords: string) => `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(keywords)}&origin=GLOBAL_SEARCH_HEADER`
const google = (q: string) => `https://www.google.com/search?q=${encodeURIComponent(q)}`

export type SearchLink = { label: string; href: string; hint?: string }

export function contactSearchLinks(company: string, known: { name: string; title?: string | null }[] = []): SearchLink[] {
  const n = searchName(company)
  return [
    { label: 'HR / Recruiting', href: people(`"${n}" (HR OR Personal OR Recruiting OR Recruiter OR "Talent Acquisition" OR People)`), hint: `LinkedIn-Personensuche nach „${n}“` },
    { label: 'Geschäftsführung', href: people(`"${n}" (Geschäftsführer OR Geschäftsführerin OR CEO OR "Managing Director" OR Inhaber OR Gründer OR Founder)`), hint: `LinkedIn-Personensuche nach „${n}“` },
    // Fallbacks when the people search stays empty: the company page (tab "Personen") and Google over LinkedIn profiles
    { label: 'Firmenseite', href: companies(n), hint: 'Firmenseite öffnen → Reiter „Personen“ zeigt alle, die dort arbeiten' },
    { label: 'Google', href: google(`site:linkedin.com/in "${n}" (HR OR Personal OR Recruiting OR Geschäftsführer)`), hint: 'Google-Suche über LinkedIn-Profile' },
    ...known.slice(0, 4).map(p => ({ label: p.name, href: people(`${p.name} ${n}`), hint: p.title ?? undefined })),
  ]
}
