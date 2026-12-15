// Pure template rendering for e-mail campaigns (used on the server and for the preview in the browser)
export type CampaignFirm = { id: string; name: string; email: string; city: string | null; branch: string | null; kind: string | null }

export const PLACEHOLDERS = ['{{anrede}}', '{{firma}}', '{{ort}}', '{{branche}}', '{{art}}'] as const

export function render(template: string, f: CampaignFirm, a: { address: 'du' | 'sie'; kindLabels: Record<string, string> }) {
  const art = (f.kind && a.kindLabels[f.kind]) || f.branch || 'Betrieb'
  const anrede = a.address === 'du' ? `Hallo Team von ${f.name},` : `Guten Tag, liebes Team von ${f.name},`
  return template
    .replace(/\{\{\s*anrede\s*\}\}/gi, anrede)
    .replace(/\{\{\s*firma\s*\}\}/gi, f.name)
    .replace(/\{\{\s*ort\s*\}\}/gi, f.city || (a.address === 'du' ? 'eurer Region' : 'Ihrer Region'))
    .replace(/\{\{\s*branche\s*\}\}/gi, f.branch || (a.address === 'du' ? 'eurer Branche' : 'Ihrer Branche'))
    .replace(/\{\{\s*art\s*\}\}/gi, art)
}

