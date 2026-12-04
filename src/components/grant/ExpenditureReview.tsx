'use client'

import { useEffect, useState } from 'react'
import { useSession } from 'next-auth/react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { toast } from 'sonner'

type Claim = {
  id: string; grantInId: string; stage: string | null; billStatus: string; title: string | null; description: string | null
  amount: number | null; billType: string; billDate: string; userId: string; user: { name: string | null }; fileUrl: string
  grantIn: { projectCode: string | null; facultyAuthors: { userId: string; user: { name: string | null } | null }[] }
  piReviewedAt: string | null; forwardedAt: string | null
  comments: { id: string; authorRole: string; comment: string }[]
  documentVersions: { fileId: string; versionNumber: number; changeReason: string | null }[]
}
const labels: Record<string,string> = { START_PI: 'Start PI review', PI_UPDATE: 'Request correction', VERIFY: 'Verify expenditure',
  FORWARD: 'Forward to Admin', START_ADMIN: 'Start administrative review', ADMIN_UPDATE: 'Request correction', ACCEPT: 'Accept',
  REJECT: 'Reject', PAY: 'Confirm payment', REOPEN: 'Reopen for PI review' }

export function ExpenditureReview({ grantId }: { grantId?: string }) {
  const { data: session } = useSession()
  const [claims, setClaims] = useState<Claim[]>([]), [error,setError] = useState(false), [busy,setBusy] = useState(''), [reload,setReload] = useState(0)
  const [loading,setLoading] = useState(true)
  useEffect(() => {
    if (!session?.user.id) return
    const controller = new AbortController()
    setLoading(true)
    fetch('/api/research/grant-in/bills' + (grantId ? '?grantId=' + grantId : ''), { signal: controller.signal })
      .then(async r => { if (!r.ok) throw Error(); const data = await r.json(); if (!controller.signal.aborted) { setClaims(data.bills); setError(false) } })
      .catch(() => { if (!controller.signal.aborted) setError(true) }).finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [session?.user.id, grantId, reload])
  const user = session?.user
  if (!user || user.role === 'EDITOR') return null
  async function submit(url: string, options: RequestInit, id: string) {
    setBusy(id)
    try { const r = await fetch(url, options); if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || 'Action unavailable')
      setReload(n=>n+1); toast.success('Expenditure updated') } catch(e) { toast.error(e instanceof Error ? e.message : 'Update failed') } finally { setBusy('') }
  }
  return <main className="mx-auto grid max-w-5xl gap-4 p-4 md:p-6"><h1 className="text-2xl font-bold">Expenditure review</h1>
    {loading ? <p>Loading submissions…</p> : error ? <Button onClick={() => setReload(n=>n+1)}>Retry submissions</Button> : !claims.length && <p>No submissions available.</p>}
    {!error && claims.map(c => {
      const stage = c.stage ?? (c.billStatus === 'PENDING' ? 'SUBMITTED' : c.billStatus)
      const pi = user.role === 'FACULTY' && c.grantIn.facultyAuthors.some(f=>f.userId === user.id)
      const admin = ['ADMIN','SUPERADMIN'].includes(user.role) && c.userId !== user.id
      const actions = pi && stage === 'SUBMITTED' ? ['START_PI','PI_UPDATE'] : pi && stage === 'PI_REVIEW' ? ['VERIFY','PI_UPDATE'] :
        pi && stage === 'PI_VERIFIED' ? ['FORWARD'] : admin && stage === 'FORWARDED_TO_ADMIN' ? ['START_ADMIN'] :
        admin && stage === 'ADMIN_REVIEW' ? ['ACCEPT','ADMIN_UPDATE','REJECT'] : admin && stage === 'ACCEPTED' ? ['PAY'] : []
      if (admin && user.role === 'SUPERADMIN' && ['ACCEPTED','REJECTED'].includes(stage)) actions.push('REOPEN')
      const url = '/api/research/grant-in/' + c.grantInId + '/bills/' + c.id
      return <article className="space-y-3 rounded-lg border bg-card p-4" key={c.id}>
        <h2 className="font-semibold">{c.title || c.billType} · {c.grantIn.projectCode || 'Grant'}</h2>
        <p>{stage.replaceAll('_',' ')} · {c.user.name} · {c.billType} · ₹{c.amount} · {new Date(c.billDate).toLocaleDateString()}</p>
        {c.description && <p>{c.description}</p>}<p className="text-sm">PI: {c.grantIn.facultyAuthors.map(f=>f.user?.name).filter(Boolean).join(', ')}</p>
        {c.piReviewedAt && <p className="text-sm">Verified {new Date(c.piReviewedAt).toLocaleString()}</p>}
        <div className="flex flex-wrap gap-3"><a className="underline" href={c.fileUrl+'?preview=1'} target="_blank" rel="noreferrer">Preview PDF</a><a className="underline" href={c.fileUrl}>Download receipt</a></div>
        <details><summary>Documents and comments</summary><ul>{c.documentVersions.map(v=><li key={v.fileId}><a className="underline" href={'/api/research/grant-in/'+c.grantInId+'/bills/file/'+v.fileId+'?preview=1'} target="_blank" rel="noreferrer">Version {v.versionNumber}</a> {v.changeReason}</li>)}</ul>
          {c.comments.map(note=><p key={note.id}>{note.authorRole} · {note.comment}</p>)}</details>
        {actions.length > 0 && <form className="space-y-2" onSubmit={e=>{
          e.preventDefault(); const form = new FormData(e.currentTarget), action = ((e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement).value
          void submit(url,{ method:'PATCH', headers:{ 'Content-Type':'application/json' },body:JSON.stringify({ action,reason:form.get('reason'),paymentReference:form.get('paymentReference') }) },c.id)
        }}><Input name="reason" aria-label="Review comment" placeholder="Review comment or correction reason" />
          {actions.includes('PAY') && <Input name="paymentReference" aria-label="Payment reference" placeholder="Payment reference" />}
          <div className="flex flex-wrap gap-2">{actions.map(a=><Button key={a} value={a} disabled={!!busy} size="sm">{labels[a]}</Button>)}</div></form>}
        {user.id === c.userId && ['PI_NEEDS_UPDATE','ADMIN_NEEDS_UPDATE'].includes(stage) && <form className="space-y-2" onSubmit={e=>{
          e.preventDefault();void submit(url+'/correction',{ method:'POST',body:new FormData(e.currentTarget) },c.id)
        }}><Input name="reason" aria-label="Correction note" placeholder="What changed?" required /><Input type="file" name="file" accept="application/pdf" required aria-label="Corrected PDF"/>
          <Button disabled={!!busy}>Resubmit to PI</Button></form>}
      </article>
    })}
  </main>
}
