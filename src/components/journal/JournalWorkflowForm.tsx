'use client'

import { useEffect, useId, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { BookOpen, FileText, Upload, UsersRound, type LucideIcon } from 'lucide-react'
import { MultiSelectUsers } from '@/components/ui/multi-select'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { uploadFile } from '@/lib/appwrite'
import { editSubmission, paperFields, submission, venueFields, venueOptions, type EditInput, type SubmissionInput, type TeamInput } from '@/lib/validations/journal-workflow'
import { JournalRequestError, journalEndpoint, journalFetch } from '@/lib/research/journal-client'
import type { JournalDetail } from '@/lib/research/journal-queries'

type Account = { id: string; name: string | null; email: string; role: 'STUDENT' | 'FACULTY' }
type Author = { key: string; id?: string; userId?: string | null; role: 'TEAM_LEAD' | 'AUTHOR' | 'PI' | 'CO_PI'; name?: string | null; email?: string | null; institution?: string | null; department?: string | null; designation?: string | null }
type Values = Record<string, string>
export const selectStyle = 'h-9 rounded-md border border-input bg-background px-2 text-sm shadow-xs'
const textFields = [
  ['title', 'Paper title'], ['doi', 'DOI'], ['paperLink', 'Publication URL'], ['coverImage', 'Cover image URL'],
  ['documentUrl', 'Private document URL'], ['publicationDate', 'Publication date'], ['volume', 'Volume'], ['issue', 'Issue'],
  ['registrationFees', 'Registration fees'], ['reimbursement', 'Reimbursement'],
] as const
const metadataFields = [['journalName', 'Journal name'], ['publisher', 'Publisher'], ['issn', 'ISSN'], ['impactFactor', 'Impact factor'], ['impactFactorDate', 'Impact factor date']] as const
const numberKeys = ['volume', 'issue', 'registrationFees', 'reimbursement', 'impactFactor']
const urlKeys = ['coverImage', 'documentUrl', 'paperLink']
const venueLabels = { scope: 'Scope', reviewType: 'Review type', accessType: 'Access type', indexing: 'Indexing', quartile: 'Quartile', publicationMode: 'Publication mode' }

function readValues(form: FormData, fields: string[], changed?: Values): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const field of fields) {
    const value = form.get(field)?.toString().trim() ?? ''
    if (changed && value === (changed[field] ?? '')) continue
    if (field === 'keywords') values[field] = value.split(',').map(key => key.trim()).filter(Boolean)
    else if (numberKeys.includes(field)) values[field] = value ? Number(value) : null
    else values[field] = value || null
  }
  return values
}

function textValues(object?: Record<string, unknown>) {
  return Object.fromEntries(Object.entries(object ?? {}).map(([key, value]) => [key, Array.isArray(value) ? value.join(', ') : value == null ? '' : String(value)]))
}

function Field({ name, label, values, required, issue, disabled }: { name: string; label: string; values: Values; required?: boolean; issue?: string; disabled?: boolean }) {
  const type = name.endsWith('Date') ? 'date' : numberKeys.includes(name) ? 'number' : urlKeys.includes(name) ? 'url' : 'text'
  return <label className="grid gap-1 text-sm font-medium">{label}
    <Input name={name} type={type} defaultValue={values[name]} required={required} disabled={disabled}
      min={type === 'number' ? 0 : undefined} step={type === 'number' && !['volume', 'issue'].includes(name) ? 'any' : undefined} aria-invalid={!!issue} />
    {issue && <span className="text-xs text-destructive">{issue}</span>}
  </label>
}

export function PaperFields({ values, issues, scope = 'both', required = false, disabled = false, onUploadingChange, onFieldChange }: {
  values: { paper: Values; venue: Values }; issues: Record<string, string>; scope?: 'paper' | 'venue' | 'both'; required?: boolean; disabled?: boolean
  onUploadingChange?: (uploading: boolean) => void
  onFieldChange?: () => void
}) {
  const fieldId = useId()
  const [attachments, setAttachments] = useState({
    coverImage: { url: values.paper.coverImage ?? '', name: '' },
    documentUrl: { url: values.paper.documentUrl ?? '', name: '' },
  })
  const [uploading, setUploading] = useState<keyof typeof attachments | null>(null)
  const [uploadError, setUploadError] = useState<Partial<Record<keyof typeof attachments, string>>>({})
  const coverBucket = process.env.NEXT_PUBLIC_APPWRITE_BUCKET_ID
  const documentBucket = process.env.NEXT_PUBLIC_APPWRITE_JOURNAL_DOCUMENT_BUCKET_ID

  async function uploadAttachment(field: keyof typeof attachments, file: File, bucket: string) {
    if (uploading || disabled) return
    const cover = field === 'coverImage'
    const message = cover ? 'Choose a JPEG, PNG or WebP image up to 5 MB.' : 'Choose a PDF up to 10 MB.'
    if (!file.size || file.size > (cover ? 5 : 10) * 1024 ** 2 ||
      (cover ? !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) : !/\.pdf$/i.test(file.name))) {
      setUploadError(previous => ({ ...previous, [field]: message }))
      return
    }
    setUploading(field)
    onUploadingChange?.(true)
    setUploadError(previous => ({ ...previous, [field]: '' }))
    try {
      if (!cover && await file.slice(0, 5).text() !== '%PDF-') throw new Error(message)
      const url = await uploadFile(file, bucket)
      setAttachments(previous => ({ ...previous, [field]: { url, name: file.name } }))
      onFieldChange?.()
    } catch (error) {
      setUploadError(previous => ({ ...previous, [field]: error instanceof Error && error.message === message
        ? message : 'Appwrite upload failed. Try again or check the bucket permissions.' }))
    } finally {
      setUploading(null)
      onUploadingChange?.(false)
    }
  }

  return <>
    {scope !== 'venue' && <>
      <section className="space-y-4">
        <SectionHeading icon={FileText}>Paper information</SectionHeading>
        <Field name="title" label="Paper title" values={values.paper} required={required} issue={issues['paper.title']} />
        <label className="grid gap-2 text-sm font-medium">Abstract<Textarea name="abstract" className="min-h-28" maxLength={12000} defaultValue={values.paper.abstract} aria-invalid={!!issues['paper.abstract']} /></label>
        <Field name="keywords" label="Keywords, separated by commas" values={values.paper} issue={issues['paper.keywords']} />
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {textFields.filter(([name]) => !['title', 'coverImage', 'documentUrl'].includes(name)).map(([name, label]) =>
            <Field key={name} name={name} label={label} values={values.paper} issue={issues['paper.' + name]} />)}
        </div>
      </section>
      <section className="space-y-4">
        <SectionHeading icon={Upload}>Attachments</SectionHeading>
        <div className="grid gap-4 sm:grid-cols-2">
          {([
            { field: 'coverImage', label: 'Cover image', accept: 'image/jpeg,image/png,image/webp', hint: 'JPEG, PNG or WebP · up to 5 MB', bucket: coverBucket },
            { field: 'documentUrl', label: 'Private manuscript', accept: 'application/pdf,.pdf', hint: 'PDF · up to 10 MB', bucket: documentBucket !== coverBucket ? documentBucket : undefined },
          ] as const).map(({ field, label, accept, hint, bucket }) => <div key={field} className="grid content-start gap-2 rounded-lg border border-dashed bg-muted/25 p-4">
            <input type="hidden" name={field} value={attachments[field].url} />
            <label className="grid gap-2 text-sm font-medium">{label}<span className="text-xs font-normal text-muted-foreground">{hint}</span>
              <Input type="file" accept={accept} disabled={disabled || !!uploading || !bucket} onChange={event => {
                const file = event.target.files?.[0]
                event.target.value = ''
                if (file && bucket) void uploadAttachment(field, file, bucket)
              }} />
            </label>
            {!bucket && <p className="text-xs text-muted-foreground">{field === 'documentUrl' ? 'A separate private Appwrite bucket must be configured to upload manuscripts.' : 'The Appwrite cover bucket must be configured to upload images.'}</p>}
            {uploading === field && <p role="status" className="text-xs text-muted-foreground">Uploading to Appwrite…</p>}
            {(uploadError[field] || issues['paper.' + field]) && <p role="alert" className="text-xs text-destructive">{uploadError[field] || issues['paper.' + field]}</p>}
            {attachments[field].url && <div className="flex flex-wrap items-center gap-2">
              {/^https?:\/\//i.test(attachments[field].url)
                ? <a href={attachments[field].url} target="_blank" rel="noopener noreferrer" className="break-all text-xs font-medium underline">{attachments[field].name || 'View current attachment'}</a>
                : <span className="text-xs text-muted-foreground">Existing attachment</span>}
              <Button type="button" variant="ghost" size="sm" disabled={disabled || !!uploading} onClick={() => {
                setAttachments(previous => ({ ...previous, [field]: { url: '', name: '' } }))
                onFieldChange?.()
              }}>Remove</Button>
            </div>}
          </div>)}
        </div>
      </section>
    </>}
    {scope !== 'paper' && <section className="space-y-4">
      <SectionHeading icon={BookOpen}>Journal metadata</SectionHeading>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {metadataFields.map(([name, label]) => <Field key={name} name={name} label={label} values={values.venue} required={required && name === 'journalName'} issue={issues['venue.' + name]} />)}
        {Object.entries(venueOptions).map(([name, options]) => <div key={name} className="grid gap-2 text-sm font-medium">
          <label htmlFor={fieldId + '-' + name}>{venueLabels[name as keyof typeof venueLabels]}</label>
          <Select name={name} defaultValue={values.venue[name] || undefined} required={required} onValueChange={onFieldChange}>
            <SelectTrigger id={fieldId + '-' + name} className="w-full" aria-invalid={!!issues['venue.' + name]}><SelectValue placeholder="Select an option" /></SelectTrigger>
            <SelectContent>{options.map(option => <SelectItem key={option} value={option}>{pretty(option)}</SelectItem>)}</SelectContent>
          </Select>
          {issues['venue.' + name] && <span className="text-xs text-destructive">{issues['venue.' + name]}</span>}
        </div>)}
      </div>
    </section>}
  </>
}

function SectionHeading({ icon: Icon, children }: { icon: LucideIcon; children: React.ReactNode }) {
  return <h3 className="flex items-center gap-2 border-b pb-3 font-semibold"><span className="rounded-lg bg-primary/10 p-2 text-primary"><Icon className="size-4" /></span>{children}</h3>
}

export async function findAuthor(email: string, role: Account['role']) {
  const result = await journalFetch<Account[]>(journalEndpoint + '/accounts?' + new URLSearchParams({ email, role }))
  if (!result.data[0]) throw new Error('No verified account matched that email and role.')
  return result.data[0]
}

const journalAccountSearch = (role: Account['role']) => async (search: string, signal: AbortSignal) =>
  (await journalFetch<{ id: string; name: string; email: string }[]>(journalEndpoint + '/accounts?' + new URLSearchParams({ search, role }), { signal })).data

const searchStudents = journalAccountSearch('STUDENT')
const searchFaculty = journalAccountSearch('FACULTY')

function ExternalAuthorRow({ author, faculty, onChange, onRemove }: {
  author: Author; faculty: boolean; onChange: (author: Author) => void; onRemove: () => void
}) {
  return <div className="grid gap-3 rounded-lg border p-4">
    <div className="flex items-center justify-between gap-2">
      <span className="text-sm font-medium">{faculty ? 'External Co-PI' : 'External student author'}</span>
      <Button type="button" variant="ghost" size="sm" onClick={onRemove}>Remove</Button>
    </div>
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="grid gap-2 text-sm">Author name<Input value={author.name ?? ''} disabled={!!author.id} onChange={event => onChange({ ...author, name: event.target.value })} /></label>
      <label className="grid gap-2 text-sm">Author email<Input type="email" value={author.email ?? ''} disabled={!!author.id} onChange={event => onChange({ ...author, email: event.target.value })} /></label>
      <label className="grid gap-2 text-sm">Institution<Input value={author.institution ?? ''} disabled={!!author.id} onChange={event => onChange({ ...author, institution: event.target.value })} /></label>
      <label className="grid gap-2 text-sm">Department<Input value={author.department ?? ''} disabled={!!author.id} onChange={event => onChange({ ...author, department: event.target.value })} /></label>
      {faculty && <label className="grid gap-2 text-sm">Designation<Input value={author.designation ?? ''} disabled={!!author.id} onChange={event => onChange({ ...author, designation: event.target.value })} /></label>}
    </div>
  </div>
}

type FormProps = {
  actor: { id: string; role: string; name?: string | null; email?: string | null }
  detail?: JournalDetail
  onCancel: () => void
  onSave: (value: SubmissionInput | EditInput) => Promise<void>
}

function clean(author: Author) {
  return { id: author.id, userId: author.userId ?? null, name: author.name?.trim() || null, email: author.email?.trim() || null,
    institution: author.institution?.trim() || null, department: author.department?.trim() || null }
}
export const pretty = (value: string) => value.toLowerCase().replaceAll('_', ' ').replace(/^./, char => char.toUpperCase())
export const issueMap = (error: unknown) => Object.fromEntries((error instanceof z.ZodError
  ? error.issues.map(issue => ({ field: issue.path.join('.'), message: issue.message }))
  : error instanceof JournalRequestError ? error.issues : []).map(issue => [issue.field, issue.message]))

export default function JournalWorkflowForm(props: FormProps) {
  const [formRevision, setFormRevision] = useState(0)
  return <JournalForm key={formRevision} {...props} onReset={() => setFormRevision(revision => revision + 1)} />
}

function JournalForm({ actor, detail, onCancel, onSave, onReset }: FormProps & { onReset: () => void }) {
  const values = { paper: textValues(detail?.paper), venue: textValues(detail?.venue) }
  const [students, setStudents] = useState<Author[]>(() => detail
    ? detail.students.map(author => ({ ...author, key: author.id }))
    : actor.role === 'STUDENT' ? [{ key: actor.id, userId: actor.id, name: actor.name, email: actor.email, role: 'TEAM_LEAD' }] : [])
  const [faculty, setFaculty] = useState<Author[]>(() => detail
    ? detail.faculty.map(author => ({ ...author, key: author.id }))
    : actor.role === 'FACULTY' ? [{ key: actor.id, userId: actor.id, name: actor.name, email: actor.email, role: 'CO_PI' }] : [])
  const formId = useId()
  const [uploading, setUploading] = useState(false)
  const [dirty, setDirty] = useState(false)
  const [discarding, setDiscarding] = useState<'cancel' | 'reset' | null>(null)
  const [teamChanged, setTeamChanged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<Record<string, string>>({})
  useEffect(() => {
    if (!dirty) return
    const prevent = (event: BeforeUnloadEvent) => { event.preventDefault() }
    window.addEventListener('beforeunload', prevent)
    return () => window.removeEventListener('beforeunload', prevent)
  }, [dirty])

  function changeTeam(set: typeof setStudents, update: (previous: Author[]) => Author[]) {
    set(update)
    setDirty(true)
    setTeamChanged(true)
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || uploading) return
    const form = new FormData(event.currentTarget)
    const savingDraft = event.nativeEvent instanceof SubmitEvent && event.nativeEvent.submitter?.getAttribute('value') === 'draft'
    const team: TeamInput = {
      students: students.map(author => ({ ...clean(author), role: author.role === 'TEAM_LEAD' ? 'TEAM_LEAD' : 'AUTHOR' })),
      faculty: faculty.map(author => ({ ...clean(author), designation: author.designation?.trim() || null, role: author.role === 'PI' ? 'PI' : 'CO_PI' })),
    }
    const paper = readValues(form, [...textFields.map(([name]) => name), 'abstract', 'keywords'], detail ? values.paper : undefined)
    const venue = readValues(form, [...metadataFields.map(([name]) => name), ...Object.keys(venueOptions)], detail ? values.venue : undefined)
    setBusy(true)
    setError('')
    setIssues({})
    try {
      if ((!detail || teamChanged) && students.filter(author => author.role === 'TEAM_LEAD' && author.userId).length !== 1) throw new Error('Assign a registered student as Team Lead.')
      if ((!detail || teamChanged) && !savingDraft && faculty.filter(author => author.role === 'PI' && author.userId).length !== 1 && (!detail || detail.submitted)) throw new Error('Assign a registered faculty account as PI.')
      const input = detail ? editSubmission.parse({
        revision: detail.revision, ...(Object.keys(paper).length ? { paper } : {}), ...(Object.keys(venue).length ? { venue } : {}), ...(teamChanged ? { team } : {}),
      }) : submission.parse({ paper, venue, team, submit: !savingDraft })
      await onSave(input)
      setDirty(false)
    } catch (problem) {
      setIssues(issueMap(problem))
      setError(problem instanceof z.ZodError ? 'Check the highlighted fields.' : problem instanceof Error ? problem.message : 'The journal could not be saved.')
    } finally { setBusy(false) }
  }

  return <div className="scrollbar-gradient min-h-0 flex-1 overflow-y-auto overscroll-contain">
    <form className="space-y-8 px-6 py-7 sm:px-8" onChange={() => setDirty(true)} onSubmit={save}>
      <PaperFields values={values} issues={issues} required disabled={busy} onUploadingChange={setUploading} onFieldChange={() => setDirty(true)} />
      <section className="space-y-5">
        <SectionHeading icon={UsersRound}>Authors and assignments</SectionHeading>
        <div className="grid items-start gap-4 lg:grid-cols-2">
          {[
            { title: 'Student authors', authors: students, set: setStudents, leader: 'TEAM_LEAD' as const, secondary: 'AUTHOR' as const, searchUsers: searchStudents },
            { title: 'Faculty authors', authors: faculty, set: setFaculty, leader: 'PI' as const, secondary: 'CO_PI' as const, searchUsers: searchFaculty },
          ].map(({ title, authors, set, leader, secondary, searchUsers }) => {
            const isStudent = leader === 'TEAM_LEAD'
            const registered = authors.flatMap(author => author.userId ? [{ id: author.userId, name: author.name || author.email || 'Unnamed account', email: author.email ?? '' }] : [])
            const principal = authors.find(author => author.role === leader)
            const principalLabel = isStudent ? 'Team Lead' : 'Principal Investigator'
            const controlId = formId + '-' + leader
            return <fieldset key={leader} className="min-w-0 space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-semibold">{title}</legend>
              <MultiSelectUsers isStudent={isStudent} value={registered} searchUsers={searchUsers}
                canRemove={account => account.id !== principal?.userId}
                onChange={accounts => changeTeam(set, list => [
                  ...list.filter(author => !author.userId || accounts.some(account => account.id === author.userId)),
                  ...accounts.filter(account => !list.some(author => author.userId === account.id))
                    .map(account => ({ key: account.id, userId: account.id, name: account.name, email: account.email, role: secondary })),
                ])} />
              <div className="grid gap-2 text-sm font-medium">
                <label htmlFor={controlId}>{principalLabel}</label>
                <Select value={principal?.userId || undefined} onValueChange={userId =>
                  changeTeam(set, list => list.map(author => ({ ...author, role: author.userId === userId ? leader : secondary })))}>
                  <SelectTrigger id={controlId} className="w-full" disabled={!registered.length}><SelectValue placeholder={'Select ' + principalLabel} /></SelectTrigger>
                  <SelectContent>{registered.map(account => <SelectItem key={account.id} value={account.id}>{account.name}</SelectItem>)}</SelectContent>
                </Select>
                <p className="text-xs font-normal text-muted-foreground">Choose from the registered authors above.</p>
              </div>
              {authors.filter(author => !author.userId).map(author => <ExternalAuthorRow key={author.key} author={author} faculty={!isStudent}
                onChange={value => changeTeam(set, list => list.map(row => row.key === value.key ? value : row))}
                onRemove={() => changeTeam(set, list => list.filter(row => row.key !== author.key))} />)}
              <Button type="button" variant="outline" size="sm" onClick={() => changeTeam(set, list => [...list, { key: crypto.randomUUID(), role: secondary }])}>Add external author</Button>
            </fieldset>
          })}
        </div>
      </section>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {Object.keys(issues).length > 0 && <ul className="list-disc pl-5 text-sm text-destructive">{Object.entries(issues).map(([key, message]) => <li key={key}>{key}: {message}</li>)}</ul>}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-t pt-3">
        <Button type="button" size="sm" variant="ghost" className="text-muted-foreground hover:text-foreground" disabled={!dirty || busy || uploading} onClick={() => setDiscarding('reset')}>Reset form</Button>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2.5">
          <Button type="button" variant="outline" size="sm" className="h-10 rounded-lg px-5" disabled={busy || uploading} onClick={() => dirty ? setDiscarding('cancel') : onCancel()}>Cancel</Button>
          {!detail && <Button type="submit" value="draft" variant="secondary" size="sm" className="h-10 rounded-lg px-5" disabled={busy || uploading}>Save draft</Button>}
          <Button type="submit" size="sm" className="h-10 min-w-36 rounded-lg px-6 font-semibold" disabled={busy || uploading}>{uploading ? 'Uploading attachment…' : busy ? 'Saving…' : detail ? 'Save changes' : 'Submit for PI verification'}</Button>
        </div>
      </div>
    </form>
    <AlertDialog open={!!discarding} onOpenChange={open => { if (!open) setDiscarding(null) }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>{discarding === 'reset' ? 'Reset the journal form?' : 'Discard unsaved journal changes?'}</AlertDialogTitle>
          <AlertDialogDescription>Changes made in this form will be lost.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel>Keep editing</AlertDialogCancel>
          <Button type="button" variant="destructive" onClick={discarding === 'reset' ? onReset : onCancel}>{discarding === 'reset' ? 'Reset form' : 'Discard changes'}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>
}

export function proposeFields(form: FormData, detail: JournalDetail, venue: boolean) {
  if (venue) return { venue: venueFields.partial().parse(readValues(form, [...metadataFields.map(([name]) => name), ...Object.keys(venueOptions)], textValues(detail.venue))) }
  return { paper: paperFields.partial().parse(readValues(form, [...textFields.map(([name]) => name), 'abstract', 'keywords'], textValues(detail.paper))) }
}
export const currentValues = (detail: JournalDetail) => ({ paper: textValues(detail.paper), venue: textValues(detail.venue) })
