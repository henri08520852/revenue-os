'use client'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { readCompanyWebsite } from './website'

export default function WebsiteRead({ companyId, has }: { companyId: string; has: boolean }) {
  const [busy, setBusy] = useState(false)
  const router = useRouter()
  const run = async () => {
    setBusy(true)
    const r = await readCompanyWebsite(companyId)
    setBusy(false)
    if (r.error) return toast.error(r.error)
    toast.success('Website gelesen, fließt jetzt in Nachrichten ein')
    router.refresh()
  }
  return (
    <button type="button" onClick={run} disabled={busy}
      style={{ fontSize: 12, fontWeight: 500, color: '#2563eb', background: 'none', border: 'none', cursor: busy ? 'default' : 'pointer', opacity: busy ? 0.6 : 1 }}>
      {busy ? 'Liest …' : has ? 'Neu lesen' : 'Website lesen'}
    </button>
  )
}
