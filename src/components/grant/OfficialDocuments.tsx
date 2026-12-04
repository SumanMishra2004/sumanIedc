'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'

export function OfficialDocuments({ id, canUpload }: { id: string; canUpload: boolean }) {
  const endpoint = `/api/research/grant-in/${id}/documents`
  const [versions, setVersions] = useState<{ version: number }[]>([])
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    fetch(endpoint, { signal: controller.signal }).then(async r => {
      if (!r.ok) throw Error()
      const data = await r.json()
      if (!controller.signal.aborted) { setVersions(data.documents); setError(false) }
    }).catch(() => { if (!controller.signal.aborted) setError(true) })
    return () => controller.abort()
  }, [endpoint, refresh])
  return <section className="space-y-3 rounded-lg border bg-card p-4">
    <h2 className="font-semibold">Official grant documents</h2>
    {error ? <Button variant="outline" onClick={() => setRefresh(v => v + 1)}>Retry documents</Button> :
      versions.length ? <ul>{versions.map(v => <li key={v.version}><a className="underline" href={endpoint + '?version=' + v.version}>Download version {v.version}</a></li>)}</ul> : <p>No official PDF uploaded.</p>}
    {canUpload && <form className="flex flex-wrap gap-2" onSubmit={async e => {
      e.preventDefault()
      const form = e.currentTarget
      setBusy(true)
      try {
        const result = await fetch(endpoint, { method: 'POST', body: new FormData(form) })
        if (!result.ok) throw Error()
        form.reset(); setRefresh(v => v + 1); toast.success('Official PDF version saved')
      } catch { toast.error('Could not save the official document') } finally { setBusy(false) }
    }}><Input type="file" aria-label="Official PDF" name="file" accept="application/pdf" required /><Button disabled={busy}>Upload version</Button></form>}
  </section>
}
