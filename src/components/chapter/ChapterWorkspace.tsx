'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { BookOpen, ChevronLeft, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import Link from 'next/link'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { canInitiate, isEditorial, chapterDeskPath, type ChapterActor } from '@/lib/research/chapter-access'
import ChapterTable, { BookchapterStatus } from './ChapterTable'
import ChapterStaffOverview from './ChapterStaffOverview'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { chapterEndpoint, chapterFetch, ChapterRequestError, jsonChapter } from '@/lib/research/chapter-client'
import type { ChapterDetail, ChapterPagination, ChapterRequestView } from '@/lib/research/chapter-queries'
import { requestInput, requestTypes, type EditInput, type SubmissionInput } from '@/lib/validations/chapter-workflow'
import ChapterWorkflowForm, { currentValues, issueMap, findAuthor, PaperFields, pretty, proposeFields, selectStyle } from './ChapterWorkflowForm'

type Actor = ChapterActor & { name?: string | null; email?: string | null }
const dialogLayout = 'flex w-[calc(100%-2rem)] max-w-7xl max-h-[95dvh] flex-col gap-0 overflow-hidden border-border bg-card p-0 text-card-foreground shadow-2xl'
const formDialogLayout = 'flex w-6xl max-w-[98vw] max-h-[92dvh] flex-col gap-0 overflow-hidden rounded-2xl border bg-card p-0 text-card-foreground shadow-2xl'

function ChapterFormHeader({ title, description }: { title: string; description: string }) {
  return <DialogHeader className="shrink-0 border-b bg-linear-to-br from-background via-background to-muted/30 px-6 pt-6 pb-5 sm:px-8">
    <div className="flex min-w-0 items-start gap-3.5">
      <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-sm"><BookOpen className="size-4" /></span>
      <div className="min-w-0 text-left">
        <DialogTitle className="text-lg leading-tight font-semibold tracking-tight">{title}</DialogTitle>
        <DialogDescription className="mt-0.5">{description}</DialogDescription>
      </div>
    </div>
  </DialogHeader>
}
type History = 'requests' | 'versions' | 'pi' | 'editorial' | 'publication' | 'audit'
type Version = { id: string; number: number; source: string; snapshot: unknown; createdAt: string; publishedAt: string | null }
type HistoryEntry = { id: string; createdAt: string; action?: string; status?: string; number?: number; source?: string; decisionComment?: string; comment?: string; actorRole?: string; assignedPiId?: string }

function errorMessage(error: unknown) { return error instanceof Error ? error.message : 'The chapter service is unavailable.' }

function refreshOnConflict(error: unknown, refresh: () => void) {
  if (error instanceof ChapterRequestError && error.code === 'CONCURRENT_MODIFICATION') refresh()
}

function ConfirmChapterAction({ label, onCancel, onConfirm }: { label: string; onCancel: () => void; onConfirm: () => void }) {
  return <AlertDialog open onOpenChange={open => { if (!open) onCancel() }}>
    <AlertDialogContent>
      <AlertDialogHeader><AlertDialogTitle>{label}?</AlertDialogTitle>
        <AlertDialogDescription>This will update the chapter workflow.</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><Button onClick={onConfirm}>Confirm</Button></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
function Pager({ meta, onPage }: { meta: ChapterPagination | null; onPage: (page: number) => void }) {
  if (!meta || meta.totalPages < 2) return null
  return <nav aria-label="Chapter pages" className="flex items-center gap-3">
    <Button variant="outline" size="sm" disabled={!meta.hasPreviousPage} onClick={() => onPage(meta.page - 1)}><ChevronLeft />Previous</Button>
    <span className="text-sm">{meta.page} / {meta.totalPages}</span>
    <Button variant="outline" size="sm" disabled={!meta.hasNextPage} onClick={() => onPage(meta.page + 1)}>Next<ChevronRight /></Button>
  </nav>
}

function RequestForm({ detail, onSaved, onCancel }: { detail: ChapterDetail; onSaved: () => void; onCancel: () => void }) {
  const [type, setType] = useState<(typeof requestTypes)[number]>('UPDATE')
  const [target, setTarget] = useState<'PAPER_PUBLICATION' | 'BOOK_METADATA' | 'PAPER_AND_METADATA'>('PAPER_PUBLICATION')
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [issues, setIssues] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || uploading) return
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    setIssues({})
    try {
      const input = requestInput.parse({
        revision: detail.revision, type, ...(type === 'UPGRADE' ? { upgradeTarget: target } : {}),
        description: form.get('description'), reason: form.get('reason'),
        ...(type === 'UPDATE' ? { proposedChanges: proposeFields(form, detail, false) }
          : type === 'UPGRADE' ? { proposedChanges: target === 'PAPER_AND_METADATA'
            ? { ...proposeFields(form, detail, false), ...proposeFields(form, detail, true) }
            : proposeFields(form, detail, target === 'BOOK_METADATA') } : {}),
      })
      await chapterFetch(chapterEndpoint + '/' + detail.id + '/requests', jsonChapter('POST', input))
      toast.success('Chapter request submitted')
      onSaved()
    } catch (issue) { setError(errorMessage(issue)); setIssues(issueMap(issue)) }
    finally { setBusy(false) }
  }
  return <form onSubmit={save} className="flex min-h-0 flex-1 flex-col">
    <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-5 sm:px-8">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid gap-2 text-sm">
          <label htmlFor="chapter-request-type">Request type</label>
          <Select value={type} disabled={busy || uploading} onValueChange={next => {
            const selected = requestTypes.find(value => value === next)
            if (selected) setType(selected)
          }}>
            <SelectTrigger id="chapter-request-type" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent>{requestTypes.filter(value => value !== (detail.publicationState === 'PUBLISHED' ? 'PUBLISH' : 'UNPUBLISH')).map(value =>
              <SelectItem key={value} value={value}>{pretty(value)}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        {type === 'UPGRADE' && <div className="grid gap-2 text-sm">
          <label htmlFor="chapter-upgrade-target">Upgrade target</label>
          <Select value={target} disabled={busy || uploading} onValueChange={next => {
            if (next === 'PAPER_PUBLICATION' || next === 'BOOK_METADATA' || next === 'PAPER_AND_METADATA') setTarget(next)
          }}>
            <SelectTrigger id="chapter-upgrade-target" className="w-full"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="PAPER_PUBLICATION">Paper or publication information</SelectItem>
              <SelectItem value="BOOK_METADATA">Chapter metadata</SelectItem><SelectItem value="PAPER_AND_METADATA">Paper and metadata</SelectItem>
            </SelectContent>
          </Select>
        </div>}
      </div>
      <label className="grid gap-2 text-sm">Summary<Input name="description" required maxLength={250} /></label>
      <label className="grid gap-2 text-sm">Reason<Textarea name="reason" required maxLength={2000} /></label>
      {(type === 'UPDATE' || type === 'UPGRADE') && <PaperFields key={type + target} values={currentValues(detail)} issues={issues}
        disabled={busy} onUploadingChange={setUploading} scope={type === 'UPDATE' || target === 'PAPER_PUBLICATION' ? 'paper' : target === 'BOOK_METADATA' ? 'venue' : 'both'} />}
      {error && <p role="alert" className="text-sm text-destructive">{Object.values(issues).join('. ') || error}</p>}
    </div>
    <DialogFooter className="shrink-0 border-t bg-background px-4 py-4 sm:px-8">
      <Button type="button" variant="outline" disabled={busy || uploading} onClick={onCancel}>Cancel</Button>
      <Button disabled={busy || uploading}>{uploading ? 'Uploading attachment…' : busy ? 'Submitting…' : 'Submit request'}</Button>
    </DialogFooter>
  </form>
}

function SnapshotComparison({ primary, secondary }: { primary: unknown; secondary?: unknown }) {
  const first = primary && typeof primary === 'object' && !Array.isArray(primary) ? Object.fromEntries(Object.entries(primary)) : {}
  const second = secondary && typeof secondary === 'object' && !Array.isArray(secondary) ? Object.fromEntries(Object.entries(secondary)) : {}
  return <dl className="grid gap-2 rounded-md border p-3 text-sm">
    {Array.from(new Set([...Object.keys(first), ...Object.keys(second)])).map(key => {
      const before = JSON.stringify(first[key])
      const after = JSON.stringify(second[key])
      if (secondary !== undefined && before === after) return null
      return <div key={key} className="grid gap-1 border-b pb-2 last:border-b-0">
        <dt className="font-medium">{key}</dt>
        <dd className="max-h-40 overflow-auto break-all text-muted-foreground">{before ?? '—'}</dd>
        {secondary !== undefined && <dd className="max-h-40 overflow-auto break-all">{after ?? '—'}</dd>}
      </div>
    })}
  </dl>
}

function DetailHistory({ detail, refresh, actor, initialRequest }: { detail: ChapterDetail; refresh: () => void; actor: Actor; initialRequest?: string }) {
  const [tab, setTab] = useState<History>('requests')
  const [page, setPage] = useState(1)
  const [items, setItems] = useState<HistoryEntry[]>([])
  const [requests, setRequests] = useState<ChapterRequestView[]>([])
  const [selectedRequest, setSelectedRequest] = useState(initialRequest)
  const [meta, setMeta] = useState<ChapterPagination | null>(null)
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [version, setVersion] = useState<Version | null>(null)
  const [compare, setCompare] = useState<Version | null>(null)
  const [retry, setRetry] = useState(0)
  const [decision, setDecision] = useState<{ id: string; action: string } | null>(null)
  const url = chapterEndpoint + '/' + detail.id
  useEffect(() => {
    const controller = new AbortController()
    const params = '?' + new URLSearchParams({ page: String(page), limit: '10' })
    const load = async () => {
      setLoading(true)
      setError('')
      try {
        const route = url + '/history/' + tab + params
        if (tab === 'requests') {
          if (selectedRequest) {
            const result = await chapterFetch<ChapterRequestView>(url + '/requests/' + selectedRequest, { signal: controller.signal })
            if (controller.signal.aborted) return
            setRequests([result.data])
            setMeta(null)
          } else {
            const result = await chapterFetch<ChapterRequestView[]>(route, { signal: controller.signal })
            if (controller.signal.aborted) return
            setRequests(result.data)
            setMeta(result.meta)
          }
        } else {
          const result = await chapterFetch<HistoryEntry[]>(route, { signal: controller.signal })
          if (controller.signal.aborted) return
          setItems(result.data)
          setMeta(result.meta)
        }
      } catch (issue) { if (!controller.signal.aborted) setError(errorMessage(issue)) }
      finally { if (!controller.signal.aborted) setLoading(false) }
    }
    void load()
    return () => controller.abort()
  }, [page, tab, url, detail.revision, retry, selectedRequest])

  async function process(id: string, action: string) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await chapterFetch(url + '/requests/' + id, jsonChapter('PATCH', { revision: detail.revision, action, comment: notes[id]?.trim() || undefined }))
      setNotes(current => ({ ...current, [id]: '' }))
      toast.success('Request updated')
      refresh()
    } catch (issue) { setError(errorMessage(issue)); refreshOnConflict(issue, refresh) }
    finally { setBusy(false) }
  }

  async function openVersion(id: string, comparison: boolean) {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const result = await chapterFetch<Version>(url + '/versions/' + id)
      if (comparison) setCompare(result.data)
      else { setVersion(result.data); setCompare(null) }
    } catch (issue) { setError(errorMessage(issue)) }
    finally { setBusy(false) }
  }
  const staff = detail.access.editorial || actor.role === 'SUPERADMIN'
  const tabs: History[] = staff ? ['requests', 'versions', 'pi', 'editorial', 'publication', 'audit'] : ['requests', 'versions', 'pi', 'editorial']
  return <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
    <h3 className="text-lg font-semibold">History and requests</h3>
    <div role="group" aria-label="History section" className="flex flex-wrap gap-1">{tabs.map(value => <Button key={value} variant={tab === value ? 'secondary' : 'ghost'} size="sm" aria-pressed={tab === value}
      onClick={() => { setTab(value); setPage(1); setVersion(null); setCompare(null) }}>{value === 'pi' ? 'PI verification' : pretty(value)}</Button>)}</div>
    {tab === 'requests' && selectedRequest && <Button size="sm" variant="outline" onClick={() => setSelectedRequest(undefined)}>Show all requests for this paper</Button>}
    {tab === 'versions' && detail.liveVersion && <Button size="sm" variant="outline" disabled={busy} onClick={() => void openVersion('current', false)}>Open published version {detail.liveVersion.number}</Button>}
    {loading && <p role="status" className="text-sm text-muted-foreground">Loading history…</p>}
    {error && <p role="alert" className="text-sm text-destructive">{error} <Button size="sm" variant="ghost" onClick={() => setRetry(value => value + 1)}>Retry</Button></p>}
    {!loading && !error && (tab === 'requests' ? requests.length === 0 : items.length === 0) && <p className="text-sm text-muted-foreground">No {tab} entries.</p>}
    {!loading && tab === 'requests' && <>
      {requests.map(row => {
        const pendingReply = row.status === 'UNDER_REVIEW' && !!row.clarification?.question && !row.clarification.reply
        const mayReview = detail.access.editorial && ['PENDING', 'UNDER_REVIEW'].includes(row.status)
        const mayReply = !detail.deleted && detail.access.request && row.requesterId === actor.id && pendingReply
        const note = notes[row.id] ?? ''
        return <article className="grid gap-2 rounded-md border bg-background/40 p-3 sm:p-4" key={row.id}>
        <div className="flex flex-wrap items-center gap-2"><strong>{row.description}</strong><Badge variant="outline">{pretty(row.status)}</Badge><span className="text-xs text-muted-foreground">{pretty(row.upgradeTarget || row.type)}</span></div>
        <p className="text-xs text-muted-foreground">{row.requester?.name ?? (row.requesterId === actor.id ? 'Your request' : 'Requester unavailable')} · {new Date(row.createdAt).toLocaleDateString()}</p>
        <p className="text-sm wrap-anywhere">{row.reason}</p>
        {row.decisionComment && row.decisionComment !== row.clarification?.question && <p className="text-sm text-muted-foreground">{row.decisionComment}</p>}
        {row.clarification?.question && <div className="space-y-2 rounded-md bg-secondary p-3 text-sm wrap-anywhere">
          <p><strong>Editorial question</strong> {row.clarification.question}</p>
          {row.clarification.reply ? <p><strong>Author reply</strong> {row.clarification.reply}</p> : pendingReply && <Badge variant="outline">Awaiting author reply</Badge>}
        </div>}
        {row.proposedChanges && <details><summary className="cursor-pointer text-sm">Proposed changes</summary><SnapshotComparison primary={row.proposedChanges} /></details>}
        {(mayReview || mayReply) && <label className="grid gap-1 text-sm">{mayReply ? 'Your reply' : 'Decision comment or question'}
          <Textarea value={note} onChange={event => setNotes(current => ({ ...current, [row.id]: event.target.value }))} maxLength={2000} />
        </label>}
        <div className="flex flex-wrap gap-2">
          {mayReview && ['review', 'clarify', 'approve', 'reject'].filter(action => action !== 'review' || row.status === 'PENDING').map(action =>
            <Button key={action} size="sm" variant="outline" disabled={busy || (['clarify', 'reject'].includes(action) && !note.trim()) || action === 'approve' && pendingReply}
              onClick={() => ['approve', 'reject'].includes(action) ? setDecision({ id: row.id, action }) : void process(row.id, action)}>{action === 'clarify' ? 'Request clarification' : pretty(action)}</Button>)}
          {mayReply && <Button size="sm" onClick={() => void process(row.id, 'respond')} disabled={busy || !note.trim()}>Send reply</Button>}
          {!detail.deleted && row.requesterId === actor.id && row.status === 'PENDING' && <Button size="sm" variant="outline" disabled={busy} onClick={() => void process(row.id, 'cancel')}>Cancel request</Button>}
        </div>
      </article>})}
    </>}
    {!loading && tab !== 'requests' && items.map(item => <article key={item.id} className="rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{item.number ? 'Version ' + item.number + ' · ' + pretty(item.source ?? '') : pretty(item.action ?? item.status ?? '')}</strong>
        <time className="text-muted-foreground" dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time>
      </div>
      {(item.comment || item.decisionComment) && <p>{item.comment || item.decisionComment}</p>}
      {item.actorRole && <p className="text-muted-foreground">{pretty(item.actorRole)}</p>}
      {tab === 'versions' && <div className="mt-2 flex gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void openVersion(item.id, false)}>Open version</Button>
        {version && version.id !== item.id && <Button size="sm" variant="outline" disabled={busy} onClick={() => void openVersion(item.id, true)}>Compare with version {version.number}</Button>}
      </div>}
    </article>)}
    {tab === 'versions' && version && <div className="space-y-2">
      <h4 className="font-semibold">{compare ? 'Version ' + version.number + ' and version ' + compare.number : 'Version ' + version.number}</h4>
      <SnapshotComparison primary={version.snapshot} secondary={compare?.snapshot} />
    </div>}
    <Pager meta={meta} onPage={setPage} />
    {decision && <ConfirmChapterAction label={pretty(decision.action) + ' this request'} onCancel={() => setDecision(null)}
      onConfirm={() => { setDecision(null); void process(decision.id, decision.action) }} />}
  </section>
}

function DetailPanel({ actor, detail, refresh, onUpdated, initialRequest }: { actor: Actor; detail: ChapterDetail; refresh: () => void; onUpdated: (detail: ChapterDetail) => void; initialRequest?: string }) {
  const [form, setForm] = useState<'edit' | 'request' | null>(null)
  const [comment, setComment] = useState('')
  const [linkEmail, setLinkEmail] = useState('')
  const [linkId, setLinkId] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmation, setConfirmation] = useState<{ key: string; label: string } | null>(null)
  const endpoint = chapterEndpoint + '/' + detail.id
  const pending = detail.editorialStatus === 'PENDING' || detail.editorialStatus === 'UNDER_REVIEW'
  const ready = detail.migrationState !== 'PENDING_BACKFILL'
  const actions: { key: string; label: string; reason?: boolean; confirm?: boolean }[] = []
  if (ready && detail.access.submit) actions.push({ key: 'submit', label: detail.submitted ? 'Resubmit revision' : 'Submit for PI verification' })
  if (ready && detail.access.piDecision) actions.push({ key: 'pi-accept', label: 'Accept ownership', confirm: true }, { key: 'pi-reject', label: 'Reject ownership', reason: true, confirm: true })
  if (ready && detail.access.editorial && detail.piStatus === 'ACCEPTED' && pending) {
    if (detail.editorialStatus === 'PENDING') actions.push({ key: 'editorial-review', label: 'Start review' })
    actions.push({ key: 'editorial-approve', label: 'Approve revision' }, { key: 'editorial-changes', label: 'Request changes', reason: true }, { key: 'editorial-reject', label: 'Reject revision', reason: true, confirm: true })
  }
  if (ready && detail.access.editorial && detail.piStatus === 'ACCEPTED' && detail.editorialStatus === 'APPROVED' && detail.liveVersion?.contentRevision !== detail.contentRevision) {
    actions.push({ key: 'prepare', label: 'Prepare version' }, { key: 'publish', label: 'Publish approved revision', confirm: true })
  }
  if (ready && detail.access.editorial && detail.publicationState === 'PUBLISHED') actions.push({ key: 'unpublish', label: 'Unpublish', confirm: true })
  if (ready && detail.access.delete) actions.push({ key: 'delete', label: 'Soft-delete', reason: true, confirm: true })
  if (ready && detail.access.restore) actions.push({ key: 'restore', label: 'Restore as unpublished', reason: true, confirm: true })

  async function action(key: string) {
    if (busy) return
    setBusy(true)
    setStatus('')
    try {
      const revision = detail.revision
      const updated = key === 'delete'
        ? await chapterFetch<ChapterDetail>(endpoint, jsonChapter('DELETE', { revision, reason: comment.trim() }))
        : await chapterFetch<ChapterDetail>(endpoint + '/workflow', jsonChapter('POST', {
        action: key, revision,
        ...(key === 'restore' ? { reason: comment.trim() } : /^(pi-|editorial-)/.test(key) ? { comment: comment.trim() || undefined } : {}),
      }))
      onUpdated(updated.data)
      setComment('')
      toast.success('Chapter updated')
      refresh()
    } catch (error) { setStatus(errorMessage(error)); refreshOnConflict(error, refresh) }
    finally { setBusy(false) }
  }

  async function link() {
    const student = detail.students.some(row => row.id === linkId)
    setBusy(true)
    setStatus('')
    try {
      const user = await findAuthor(linkEmail.trim(), student ? 'STUDENT' : 'FACULTY')
      await chapterFetch(endpoint + '/workflow', jsonChapter('POST', { action: 'link', revision: detail.revision, group: student ? 'student' : 'faculty', membershipId: linkId, userId: user.id }))
      toast.success('Account linked')
      setLinkEmail('')
      setLinkId('')
      refresh()
    } catch (error) { setStatus(errorMessage(error)) }
    finally { setBusy(false) }
  }

  return <section className="grid min-w-0 gap-5" aria-label="Chapter details">
    {detail.migrationState === 'NEEDS_REMEDIATION' && <p className="rounded-lg border p-3 text-sm">Legacy import. Confirm the authors, Team Lead, and PI before submitting this chapter for review.</p>}
    {detail.migrationState === 'PENDING_BACKFILL' && <p className="rounded-lg border border-chart-3/35 bg-chart-3/10 p-3 text-sm">
      <strong>Legacy record.</strong> Its historical data is available here. Workflow actions require its data to be reconciled first.
    </p>}
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/30 p-3">
      <BookchapterStatus row={detail} />
      <span className="text-sm text-muted-foreground">
        Working revision {detail.contentRevision} · {detail.liveVersion ? 'Public version ' + detail.liveVersion.number : 'No public version'}
      </span>
    </div>
    {initialRequest && <DetailHistory detail={detail} actor={actor} refresh={refresh} initialRequest={initialRequest} />}
    <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Card className="min-w-0 gap-3 py-4">
        <CardHeader><CardTitle>Working paper</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">{detail.paper.abstract || 'No abstract provided.'}</p>
          <dl className="grid gap-3 text-sm sm:grid-cols-2">
            {[
              ['DOI', detail.paper.doi], ['Publication date', detail.paper.publicationDate],
            ].map(([label, value]) => <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value ?? '—'}</dd>
            </div>)}
          </dl>
          {!!detail.paper.keywords.length && <div className="flex flex-wrap gap-1.5">{[...new Set(detail.paper.keywords)].map(keyword => <Badge className="max-w-full truncate" variant="secondary" key={keyword}>{keyword}</Badge>)}</div>}
          <div className="flex flex-wrap gap-2">
            {[
              { label: 'Cover image', url: detail.paper.imageUrl }, { label: 'Private manuscript', url: detail.paper.documentUrl },
            ].map(({ label, url }) => url && /^https?:\/\//i.test(url) &&
              <Button key={label} asChild variant="outline" size="sm"><a href={url} target="_blank" rel="noopener noreferrer">{label}</a></Button>)}
            {!detail.deleted && detail.publicationState === 'PUBLISHED' && detail.publishedVersionId &&
              <Button asChild variant="outline" size="sm"><Link href={'/research/book-chapters/' + detail.id}>Public publication</Link></Button>}
          </div>
        </CardContent>
      </Card>
      <Card className="min-w-0 gap-3 py-4">
        <CardHeader><CardTitle>Chapter venue</CardTitle></CardHeader>
        <CardContent>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {[
              ['Book title', detail.venue.bookTitle], ['Publisher', detail.venue.publisher], ['ISBN / ISSN', detail.venue.isbnIssn],
            ].map(([label, value]) => <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt><dd className="wrap-anywhere">{value ?? '—'}</dd>
            </div>)}
          </dl>
        </CardContent>
      </Card>
    </div>
    <Card className="gap-3 py-4">
      <CardHeader><CardTitle>Authors and assignments</CardTitle></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {([{ title: 'Student authors', authors: detail.students }, { title: 'Faculty authors', authors: detail.faculty }]).map(({ title, authors }) =>
          <div key={title} className="min-w-0">
            <h4 className="text-sm font-semibold">{title}</h4>
            {authors.length ? <ul className="mt-1 divide-y">{authors.map(author => <li key={author.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <span className="wrap-anywhere">{author.name || 'Name unavailable'}</span><Badge variant="outline">{author.role === 'PI' ? 'Principal Investigator' : author.role === 'CO_PI' ? 'Co-PI' : pretty(author.role)}</Badge>
            </li>)}</ul> : <p className="mt-1 text-sm text-muted-foreground">No authors listed.</p>}
          </div>)}
      </CardContent>
    </Card>
    {(detail.piDecision?.comment || detail.editorialDecision?.comment) && <div className="space-y-1 rounded-lg border p-3 text-sm">
      {detail.piDecision?.comment && <p><strong>PI comment</strong> {detail.piDecision.comment}</p>}
      {detail.editorialDecision?.comment && <p><strong>Editorial comment</strong> {detail.editorialDecision.comment}</p>}
    </div>}
    {status && <p className="text-sm text-destructive" role="alert">{status}</p>}
    {actionButtons()}
    {ready && detail.access.editorial && [...detail.students, ...detail.faculty].some(author => !author.userId && (author.role === 'AUTHOR' || author.role === 'CO_PI')) && <details className="rounded-md border p-3">
      <summary className="cursor-pointer font-medium">Link an author account</summary>
      <div className="mt-3 grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">Author<select className={selectStyle} value={linkId} onChange={event => setLinkId(event.target.value)}>
          <option value="">Select author</option>{[...detail.students, ...detail.faculty].filter(author => !author.userId && (author.role === 'AUTHOR' || author.role === 'CO_PI')).map(author => <option key={author.id} value={author.id}>{author.name || 'Name unavailable'}</option>)}
        </select></label>
        <label className="grid gap-1 text-sm">Verified account email<Input type="email" value={linkEmail} onChange={event => setLinkEmail(event.target.value)} /></label>
      </div>
      <Button className="mt-3" size="sm" variant="outline" disabled={busy || !linkId || !linkEmail.includes('@')} onClick={() => void link()}>Link matching account</Button>
    </details>}
    <Dialog open={form === 'edit'}>
      <DialogContent showCloseButton={false} className={formDialogLayout} onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
        <ChapterFormHeader title="Edit working revision" description={detail.title} />
        {form === 'edit' && <ChapterWorkflowForm key={detail.id} actor={actor} detail={detail} onCancel={() => setForm(null)}
          onSave={async input => { await chapterFetch(endpoint, jsonChapter('PATCH', input)); setForm(null); toast.success('Chapter updated'); refresh() }} />}
      </DialogContent>
    </Dialog>
    <Dialog open={form === 'request'}>
      <DialogContent showCloseButton={false} className={formDialogLayout} onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
        <ChapterFormHeader title="Make a chapter request" description={detail.title} />
        {form === 'request' && <RequestForm detail={detail} onCancel={() => setForm(null)} onSaved={() => { setForm(null); refresh() }} />}
      </DialogContent>
    </Dialog>
    {!initialRequest && <DetailHistory detail={detail} actor={actor} refresh={refresh} />}
    {confirmation && <ConfirmChapterAction label={confirmation.label} onCancel={() => setConfirmation(null)}
      onConfirm={() => { setConfirmation(null); void action(confirmation.key) }} />}
  </section>

  function actionButtons() {
    return <div className="grid gap-3">
      {actions.some(entry => entry.reason) && <label className="grid gap-1 text-sm">Decision comment or reason<Textarea maxLength={2000} value={comment} onChange={event => setComment(event.target.value)} /></label>}
      <div className="flex flex-wrap gap-2">
        {actions.map(entry => <Button key={entry.key} size="sm" variant={entry.key === 'delete' ? 'destructive' : 'outline'} disabled={busy || !!entry.reason && !comment.trim()}
          onClick={() => entry.confirm ? setConfirmation(entry) : void action(entry.key)}>{entry.label}</Button>)}
        {ready && detail.access.edit && !form && <Button size="sm" variant="outline" onClick={() => setForm('edit')}>Edit working revision</Button>}
        {ready && (detail.submitted || detail.publicationState === 'PUBLISHED') && detail.access.request && !form && <Button size="sm" variant="outline" onClick={() => setForm('request')}>Make a request</Button>}
      </div>
    </div>
  }
}

export default function ChapterWorkspace({ actor, staffPage, initialId, initialRequest, initialView, showAnalytics }: {
  actor: Actor; staffPage?: boolean; initialId?: string; initialRequest?: string; initialView?: string; showAnalytics?: boolean
}) {
  const [id, setId] = useState(initialId ?? '')
  const [requestId, setRequestId] = useState(initialRequest)
  const [detail, setDetail] = useState<ChapterDetail | null>(null)
  const [detailError, setDetailError] = useState('')
  const [creationKey, setCreationKey] = useState('')
  const [creating, setCreating] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const staff = isEditorial(actor.role)
  const overviewRole = actor.role === 'ADMIN' || staffPage && (actor.role === 'EDITOR' || actor.role === 'SUPERADMIN') ? actor.role : null
  const canCreate = canInitiate(actor.role)
  const invalidate = () => setRefresh(value => value + 1)

  useEffect(() => {
    if (!id || actor.role === 'ADMIN') return
    const controller = new AbortController()
    void chapterFetch<ChapterDetail>(chapterEndpoint + '/' + id, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setDetail(result.data); setDetailError('') } })
      .catch(problem => { if (!controller.signal.aborted) setDetailError(errorMessage(problem)) })
    return () => controller.abort()
  }, [actor.role, id, refresh])

  function openChapter(bookChapterId: string, selectedRequest?: string) {
    setDetailError('')
    setId(bookChapterId)
    setRequestId(selectedRequest)
  }

  function closeChapter() {
    setId('')
    setRequestId(undefined)
    setDetail(null)
    setDetailError('')
  }

  return <main className="flex min-h-full w-full min-w-0 flex-col gap-5 bg-background p-4 md:p-6 lg:p-8">
    {overviewRole ? <ChapterStaffOverview role={overviewRole} refresh={refresh} initialView={initialView} showAnalytics={!!showAnalytics} /> : <h1 className="sr-only">Chapter workspace</h1>}
    {actor.role !== 'ADMIN' && !showAnalytics && <ChapterTable role={actor.role} initialView={initialView} refresh={refresh} onOpen={openChapter} onChanged={invalidate}
      heading={staffPage ? 'Chapter records' : 'Book chapters'} actions={<>
        {staff && !staffPage && <Button asChild size="sm" variant="outline"><Link href={chapterDeskPath}>Chapter desk</Link></Button>}
        {staff && staffPage && <Button asChild size="sm" variant="outline"><Link href="/dashboard/book-chapters?view=author">My authorships</Link></Button>}
        {canCreate && <Button className="gap-2 font-medium" onClick={() => { setCreationKey(crypto.randomUUID()); setCreating(true) }}><BookOpen />Add Chapter</Button>}
      </>} />}
    <Dialog open={creating}>
      <DialogContent showCloseButton={false} className={formDialogLayout} onEscapeKeyDown={event => event.preventDefault()} onInteractOutside={event => event.preventDefault()}>
        <ChapterFormHeader title="New chapter submission" description="Enter the chapter, book, and author details." />
        <ChapterWorkflowForm actor={actor} onCancel={() => setCreating(false)} onSave={async (input: SubmissionInput | EditInput) => {
          const result = await chapterFetch<ChapterDetail>(chapterEndpoint, { ...jsonChapter('POST', input), headers: { 'Idempotency-Key': creationKey } })
          setCreating(false)
          setDetail(result.data)
          openChapter(result.data.id)
          invalidate()
          toast.success(result.message)
        }} />
      </DialogContent>
    </Dialog>
    <Dialog open={!!id && actor.role !== 'ADMIN'} onOpenChange={open => { if (!open) closeChapter() }}>
      <DialogContent className={dialogLayout}>
        <DialogHeader className="shrink-0 border-b border-border/50 bg-linear-to-r from-primary/10 to-secondary/10 p-6 text-left backdrop-blur-sm">
          <DialogTitle className="mr-6 line-clamp-3 text-2xl leading-tight font-bold wrap-anywhere sm:text-3xl">{detail?.id === id ? detail.title : 'Chapter details'}</DialogTitle>
          <DialogDescription>{detail?.id === id ? detail.bookTitle : 'View the chapter and its workflow.'}</DialogDescription>
        </DialogHeader>
        <div className="scrollbar-gradient min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {detailError ? <p role="alert" className="text-sm text-destructive">{detailError} <Button variant="ghost" size="sm" onClick={invalidate}>Retry</Button></p>
            : detail?.id === id ? <DetailPanel key={id + (requestId ?? '')} actor={actor} detail={detail} refresh={invalidate} onUpdated={setDetail} initialRequest={requestId} />
            : <p role="status" className="text-sm text-muted-foreground">Loading chapter details…</p>}
        </div>
      </DialogContent>
    </Dialog>
  </main>
}
