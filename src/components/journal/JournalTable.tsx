'use client'

import { useEffect, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef, type ColumnFiltersState, type PaginationState } from '@tanstack/react-table'
import { ArrowUpDown, BookOpen, Calendar, ChevronDown, ChevronLeft, ChevronRight, Ellipsis, Eye, ExternalLink, FileDown, LayoutGrid, List, ListFilter, Loader2, Search, Users } from 'lucide-react'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { isEditorial, type JournalActor } from '@/lib/research/journal-access'
import { journalEndpoint, journalFetch } from '@/lib/research/journal-client'
import type { JournalPagination, JournalRequestView, JournalSummary } from '@/lib/research/journal-queries'
import { requestTypes } from '@/lib/validations/journal-workflow'
import { pretty } from './JournalWorkflowForm'

const journalDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' })
const publicationDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
const reviewStates = ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED']
const publicationStates = ['PUBLISHED', 'UNPUBLISHED']
const sortOptions = [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'title', label: 'Title A to Z' }, { value: 'updated', label: 'Recently updated' }]
const staffViews: Record<string, { label: string; filters: Record<string, string> }> = {
  awaitingPi: { label: 'Awaiting PI verification', filters: { scope: 'awaitingPi' } },
  editorial: { label: 'Editorial review queue', filters: { scope: 'editorial' } },
  approved: { label: 'Editorially approved', filters: { review: 'APPROVED' } },
  rejected: { label: 'Editorially rejected', filters: { review: 'REJECTED' } },
  changes: { label: 'Changes requested', filters: { review: 'CHANGES_REQUESTED' } },
  published: { label: 'Published journals', filters: { state: 'PUBLISHED' } },
  unpublished: { label: 'Unpublished journals', filters: { state: 'UNPUBLISHED' } },
  updated: { label: 'Recently updated', filters: {} },
  legacy: { label: 'Legacy records', filters: { scope: 'legacy' } },
}
const superadminViews = {
  deleted: { label: 'Deleted journals', filters: { deleted: 'deleted' } },
  allRecords: { label: 'All records including deleted', filters: { deleted: 'all' } },
}
const staffViewFilters: typeof staffViews = { ...staffViews, ...superadminViews }
type Row = { kind: 'record'; journal: JournalSummary } | { kind: 'request'; request: JournalRequestView }
const toolbarButton = 'h-9 gap-2 border-dashed bg-muted/40 hover:bg-muted'
const headerButton = 'border border-border bg-secondary text-secondary-foreground hover:bg-accent'
type OpenJournal = (id: string, requestId?: string) => void

const journalId = (row: Row) => row.kind === 'record' ? row.journal.id : row.request.journalId
const rowTitle = (row: Row) => row.kind === 'record' ? row.journal.title : row.request.description
const createdDate = (row: Row) => journalDate.format(new Date(row.kind === 'record' ? row.journal.createdAt : row.request.createdAt))

function JournalRowActions({ row, onOpen }: { row: Row; onOpen: OpenJournal }) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8" aria-label="Journal row actions"><Ellipsis /></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end">
      <DropdownMenuItem onSelect={() => onOpen(journalId(row), row.kind === 'request' ? row.request.id : undefined)}><Eye /> {row.kind === 'request' ? 'Open request' : 'Open journal'}</DropdownMenuItem>
      {row.kind === 'record' && !row.journal.deleted && row.journal.publicationState === 'PUBLISHED' && row.journal.publishedVersionId &&
        <DropdownMenuItem asChild><Link href={'/research/journal/' + row.journal.id}><ExternalLink /> View public publication</Link></DropdownMenuItem>}
    </DropdownMenuContent>
  </DropdownMenu>
}

function JournalChoice({ label, options, value, onChange }: {
  label: string; options: { value: string; label: string }[]; value: string; onChange: (value: string) => void
}) {
  return <DropdownMenu>
    <DropdownMenuTrigger asChild>
      <Button variant="outline" size="sm" className={toolbarButton}><ChevronDown /><span>{label}</span></Button>
    </DropdownMenuTrigger>
    <DropdownMenuContent align="start" className="w-56">
      <DropdownMenuLabel>{label}</DropdownMenuLabel><DropdownMenuSeparator />
      <DropdownMenuRadioGroup value={value} onValueChange={onChange}>
        {options.map(option => <DropdownMenuRadioItem key={option.value} value={option.value}>{option.label}</DropdownMenuRadioItem>)}
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenu>
}

function reviewLabel(row: JournalSummary) {
  if (!row.submitted) return 'Draft'
  if (row.piStatus === 'PENDING') return 'Awaiting PI verification'
  if (row.piStatus === 'REJECTED') return 'PI rejected'
  return row.editorialStatus ? 'Editorial · ' + pretty(row.editorialStatus) : 'Awaiting review'
}

function PublicationBadge({ row }: { row: JournalSummary }) {
  return <Badge variant="outline" className={row.publicationState === 'PUBLISHED' && !row.deleted ? 'border-chart-2/30 bg-chart-2/10 font-medium text-foreground' : 'bg-muted/40 font-medium'}>
    <span className={'size-1.5 rounded-full ' + (row.publicationState === 'PUBLISHED' && !row.deleted ? 'bg-chart-2' : 'bg-muted-foreground')} />
    {row.deleted ? 'Deleted' : pretty(row.publicationState)}
  </Badge>
}

export function JournalStatus({ row }: { row: JournalSummary }) {
  return <div className="flex flex-wrap gap-1">
    <PublicationBadge row={row} />
    <Badge variant="secondary">{reviewLabel(row)}</Badge>
    {row.migrationState !== 'READY' && <Badge variant="outline">{pretty(row.migrationState)}</Badge>}
  </div>
}

function SelectFilter({ label, value, onChange, options, placeholder }: {
  label: string
  value: string
  onChange: (value: string) => void
  options: { value: string; label: string }[]
  placeholder?: string
}) {
  return <label className="grid gap-2 text-sm font-medium">
    {label}
    <Select value={value || 'any'} onValueChange={next => onChange(next === 'any' ? '' : next)}>
      <SelectTrigger aria-label={label} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        {placeholder && <SelectItem value="any">{placeholder}</SelectItem>}
        {options.map(option => <SelectItem value={option.value} key={option.value}>{option.label}</SelectItem>)}
      </SelectContent>
    </Select>
  </label>
}

function JournalFiltersDialog({ filters, fixed, allowDeleted, onApply, onClose }: {
  filters: ColumnFiltersState
  fixed: Record<string, string>
  allowDeleted: boolean
  onApply: (filters: ColumnFiltersState) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState(filters)
  const value = (field: string) => String(draft.find(filter => filter.id === field)?.value ?? '')
  const update = (id: string, next: string) => setDraft(current => [
    ...current.filter(filter => filter.id !== id), ...(next ? [{ id, value: next }] : []),
  ])
  const invalid = Boolean(value('from') && value('to') && value('from') > value('to'))

  return <Dialog open onOpenChange={open => { if (!open) onClose() }}>
    <DialogContent className="flex max-h-[90dvh] max-w-3xl flex-col">
      <DialogHeader><DialogTitle className="flex items-center gap-2"><ListFilter className="size-5" />Filter journals</DialogTitle><DialogDescription>Filters apply across all pages in the current view.</DialogDescription></DialogHeader>
      <form className="grid gap-4 overflow-y-auto" onSubmit={event => { event.preventDefault(); if (!invalid) onApply(draft) }}>
        {!fixed.state && <SelectFilter label="Publication status" value={value('state')} onChange={next => update('state', next)}
          placeholder="Any publication status" options={publicationStates.map(status => ({ value: status, label: pretty(status) }))} />}
        {!fixed.review && <SelectFilter label="Editorial status" value={value('review')} onChange={next => update('review', next)}
          placeholder="Any editorial status" options={reviewStates.map(status => ({ value: status, label: pretty(status) }))} />}
        {allowDeleted && !fixed.deleted && <SelectFilter label="Record status" value={value('deleted')} onChange={next => update('deleted', next)}
          placeholder="Active records" options={[{ value: 'deleted', label: 'Deleted records' }, { value: 'all', label: 'All records' }]} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-2 text-sm font-medium">Created from<Input type="date" value={value('from')} onChange={event => update('from', event.target.value)} /></label>
          <label className="grid gap-2 text-sm font-medium">Created through<Input type="date" value={value('to')} onChange={event => update('to', event.target.value)} /></label>
        </div>
        {invalid && <p role="alert" className="text-sm text-destructive">The end date must be on or after the start date.</p>}
        <DialogFooter className="pt-4">
          <Button type="button" variant="outline" disabled={!draft.length} onClick={() => setDraft([])}>Clear all filters</Button>
          <Button type="submit" disabled={invalid}>Apply filters</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}

function viewsFor(role: JournalActor['role']) {
  const editorial = isEditorial(role)
  return [
    { value: 'default', label: editorial ? 'All journals' : 'My journals' },
    { value: 'created', label: 'Created by me' },
    { value: 'author', label: 'My authorships' },
    ...(role === 'STUDENT' ? [{ value: 'lead', label: 'My Team Lead assignments' }] : []),
    ...(role === 'FACULTY' ? [{ value: 'pi', label: 'My PI assignments' }, { value: 'piQueue', label: 'Pending PI verification' }] : []),
    ...(editorial ? [...Object.entries(staffViews).map(([value, entry]) => ({ value, label: entry.label })), { value: 'queue', label: 'Open author requests' }] : []),
    ...(role === 'SUPERADMIN' ? Object.entries(superadminViews).map(([value, entry]) => ({ value, label: entry.label })) : []),
    { value: 'ownRequests', label: 'My requests' },
  ]
}

export default function JournalTable({ role, initialView, refresh, onOpen, heading, actions }: {
  role: JournalActor['role']; initialView?: string; refresh: number; onOpen: OpenJournal;
  heading: string; actions?: ReactNode
}) {
  const views = viewsFor(role)
  const [view, setView] = useState(() => views.find(option => option.value === initialView)?.value ?? 'default')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [sort, setSort] = useState(view === 'updated' ? 'updated' : 'newest')
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 10 })
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>([])
  const [rows, setRows] = useState<Row[]>([])
  const [meta, setMeta] = useState<JournalPagination | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [dialog, setDialog] = useState<'filter' | 'export' | null>(null)
  const [exporting, setExporting] = useState(false)
  const [exportMode, setExportMode] = useState<'page' | 'all'>('all')
  const [retry, setRetry] = useState(0)
  const [viewMode, setViewMode] = useState<'table' | 'card'>('table')
  const requests = view === 'ownRequests' || view === 'queue'
  const viewFilters = staffViewFilters[view]?.filters ?? {}
  const filterValue = (id: string) => String(columnFilters.find(filter => filter.id === id)?.value ?? 'any')

  function changeFilter(id: string, value: string) {
    setColumnFilters(current => [...current.filter(filter => filter.id !== id), ...(value === 'any' ? [] : [{ id, value }])])
    setPagination(current => ({ ...current, pageIndex: 0 }))
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (query.trim() !== search) {
        setSearch(query.trim())
        setPagination(current => ({ ...current, pageIndex: 0 }))
      }
    }, 250)
    return () => window.clearTimeout(timer)
  }, [query, search])

  const params = new URLSearchParams({ page: String(pagination.pageIndex + 1), limit: String(pagination.pageSize) })
  if (search) params.set('query', search)
  for (const filter of columnFilters) if (typeof filter.value === 'string') params.set(filter.id, filter.value)
  if (requests) params.set('queue', view === 'queue' ? 'editorial' : 'own')
  else {
    if (view !== 'default' && !staffViewFilters[view]) params.set('scope', view)
    params.set('sort', sort)
    for (const [key, value] of Object.entries(viewFilters)) params.set(key, value)
  }
  const queryString = params.toString()

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      setLoading(true)
      setError('')
      try {
        if (requests) {
          const result = await journalFetch<JournalRequestView[]>(journalEndpoint + '/requests?' + queryString, { signal })
          if (signal.aborted) return
          if (result.meta && result.meta.page > Math.max(1, result.meta.totalPages)) {
            setPagination(current => ({ ...current, pageIndex: Math.max(0, result.meta!.totalPages - 1) }))
            return
          }
          setRows(result.data.map(request => ({ kind: 'request', request })))
          setMeta(result.meta)
        } else {
          const result = await journalFetch<JournalSummary[]>(journalEndpoint + '?' + queryString, { signal })
          if (signal.aborted) return
          if (result.meta && result.meta.page > Math.max(1, result.meta.totalPages)) {
            setPagination(current => ({ ...current, pageIndex: Math.max(0, result.meta!.totalPages - 1) }))
            return
          }
          setRows(result.data.map(journal => ({ kind: 'record', journal })))
          setMeta(result.meta)
        }
      } catch (problem) {
        if (!signal.aborted) setError(problem instanceof Error ? problem.message : 'Could not load journal records.')
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    void load()
    return () => controller.abort()
  }, [queryString, requests, refresh, retry])

  const columns: ColumnDef<Row>[] = [
    {
      id: 'title', header: requests ? 'Request' : () => <Button variant="ghost" size="sm" className="-ml-3" aria-pressed={sort === 'title'} onClick={() => {
        setSort(sort === 'title' ? 'newest' : 'title')
        table.setPageIndex(0)
      }}>Title <ArrowUpDown /></Button>,
      cell: ({ row: { original } }) => <div className="flex min-w-0 flex-col">
        <button type="button" title={rowTitle(original)} className="max-w-60 truncate text-left font-semibold text-foreground hover:underline focus-visible:outline-primary"
          onClick={() => onOpen(journalId(original), original.kind === 'request' ? original.request.id : undefined)}>
          {rowTitle(original)}
        </button>
        {original.kind === 'record' && <p className="max-w-60 truncate text-xs text-muted-foreground" title={original.journal.doi ?? undefined}>{original.journal.doi ?? 'No DOI'}</p>}
        {original.kind === 'request' && original.request.journal?.title && <p className="max-w-60 truncate text-xs text-muted-foreground">{original.request.journal.title}</p>}
      </div>,
    },
    ...(requests ? [{ id: 'type', header: 'Request type', cell: ({ row: { original } }) => original.kind === 'request' ? pretty(original.request.upgradeTarget ?? original.request.type) : null } satisfies ColumnDef<Row>] : []),
    {
      id: 'status', header: 'Status',
      cell: ({ row: { original } }) => original.kind === 'record' ? <PublicationBadge row={original.journal} /> :
        <Badge variant="outline">{original.request.status === 'UNDER_REVIEW' && original.request.clarification?.question && !original.request.clarification.reply ? 'Awaiting author' : pretty(original.request.status)}</Badge>,
    },
    ...(!requests ? [
      { id: 'review', header: 'Reviewer Status', cell: ({ row: { original } }) => original.kind === 'record' && <div className="flex flex-wrap items-center gap-1.5">
        <span className="size-2 shrink-0 rounded-full bg-chart-2" />
        <span className="font-semibold">{reviewLabel(original.journal)}</span>
        {original.journal.migrationState !== 'READY' && <Badge variant="outline">{pretty(original.journal.migrationState)}</Badge>}
      </div> },
      { id: 'authors', header: 'Authors', cell: ({ row: { original } }) => original.kind === 'record' && <div className="flex max-w-40 flex-wrap gap-1">
        {original.journal.authors.slice(0, 3).map(({ id, name }) => <span key={id} title={name ?? 'Name unavailable'} aria-label={name ?? 'Name unavailable'} className="inline-flex size-7 items-center justify-center rounded-full border bg-muted font-semibold">
          {name?.trim().split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?'}
        </span>)}
        {original.journal.authors.length > 3 && <span className="self-center text-muted-foreground">+{original.journal.authors.length - 3}</span>}
        {!original.journal.authors.length && '—'}
      </div> },
      { id: 'venue', header: 'Journal / Publisher', cell: ({ row: { original } }) => original.kind === 'record' && <div className="grid max-w-48 gap-0.5">
        <span className="truncate" title={original.journal.journalName}>{original.journal.journalName}</span>
        {original.journal.publisher && <span className="truncate text-muted-foreground" title={original.journal.publisher}>{original.journal.publisher}</span>}
      </div> },
      { id: 'published', header: 'Publication Date', cell: ({ row: { original } }) => original.kind === 'record' && (original.journal.publicationDate ? publicationDate.format(new Date(original.journal.publicationDate)) : '—') },
    ] satisfies ColumnDef<Row>[] : []),
    {
      id: 'created', header: sort === 'updated' && !requests ? 'Updated At' : 'Created At',
      cell: ({ row: { original } }) => <span className="text-muted-foreground">
        {sort === 'updated' && original.kind === 'record' ? journalDate.format(new Date(original.journal.updatedAt)) : createdDate(original)}
      </span>,
    },
    {
      id: 'actions', header: () => <span className="sr-only">Actions</span>,
      cell: ({ row: { original } }) => <JournalRowActions row={original} onOpen={onOpen} />,
    },
  ]

  // TanStack controls the table state; the journal API filters the complete authorized dataset.
  // eslint-disable-next-line react-hooks/incompatible-library -- TanStack Table v8 uses its own state.
  const table = useReactTable({
    data: rows, columns, getCoreRowModel: getCoreRowModel(),
    manualFiltering: true, manualPagination: true, rowCount: meta?.total ?? 0,
    getRowId: row => row.kind === 'record' ? row.journal.id : row.request.id,
    onPaginationChange: setPagination, onColumnFiltersChange: setColumnFilters, onGlobalFilterChange: setQuery,
    state: { pagination, columnFilters, globalFilter: query },
  })

  async function download(mode: 'page' | 'all') {
    setExporting(true)
    try {
      const filters = new URLSearchParams(queryString)
      filters.set('mode', mode)
      const response = await fetch(journalEndpoint + '/export?' + filters, { cache: 'no-store' })
      if (!response.ok) {
        const problem = await response.json().catch(() => null)
        throw new Error(problem?.message ?? 'Could not export journals.')
      }
      const url = URL.createObjectURL(await response.blob())
      const link = document.createElement('a')
      link.href = url
      link.download = 'journals.csv'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
      setDialog(null)
    } catch (problem) {
      toast.error(problem instanceof Error ? problem.message : 'Could not export journals.')
    } finally { setExporting(false) }
  }

  const status = filterValue('state')
  const requestStatuses = view === 'queue' ? ['PENDING', 'UNDER_REVIEW'] : ['PENDING', 'UNDER_REVIEW', 'APPROVED', 'REJECTED', 'CANCELLED']
  const displayedRows = table.getRowModel().rows
  const pageCount = Math.max(1, table.getPageCount())
  const ready = !loading && !error
  const total = meta?.total ?? 0
  const start = total && rows.length ? pagination.pageIndex * pagination.pageSize + 1 : 0
  const end = start ? start + rows.length - 1 : 0

  return <Card id="journal-records" className="w-full min-w-0 scroll-mt-4 gap-3 py-0">
    <CardHeader className="space-y-4 border-b px-4 pt-4 pb-3! sm:px-5">
      <div className="flex flex-col gap-4 sm:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-3">
          <div className="grid size-8 place-items-center rounded-lg bg-secondary"><BookOpen className="size-4 text-primary" /></div>
          <h2 className="text-lg font-semibold tracking-tight sm:text-xl">{heading}</h2>
        </div>
        <div className="flex flex-wrap gap-2">
          {!requests && <Button variant="secondary" size="sm" className={headerButton}
            disabled={!ready || query.trim() !== search || !total} onClick={() => { setExportMode('all'); setDialog('export') }}><FileDown className="mr-2" />Export</Button>}
          {actions}
        </div>
      </div>
    </CardHeader>

    <CardContent className="flex min-w-0 flex-col gap-3 px-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative w-full lg:w-78">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} maxLength={150} aria-label={requests ? 'Search requests' : 'Search journals'} className="h-9 bg-background pl-9"
              onChange={event => table.setGlobalFilter(event.target.value)} placeholder={requests ? 'Search request or paper title...' : 'Search titles, DOI or venue...'} />
          </div>
          <Separator orientation="vertical" className="hidden h-6 sm:block" />
        <div className="flex flex-wrap items-center gap-2">
          {!requests && !viewFilters.state && <JournalChoice label={status === 'any' ? 'Publication status' : pretty(status)} value={status}
            options={[{ value: 'any', label: 'All statuses' }, ...publicationStates.map(value => ({ value, label: pretty(value) }))]}
            onChange={value => changeFilter('state', value)} />}
          {requests && <>
            <JournalChoice label={filterValue('type') === 'any' ? 'Request type' : pretty(filterValue('type'))} value={filterValue('type')}
              options={[{ value: 'any', label: 'All types' }, ...requestTypes.map(value => ({ value, label: pretty(value) }))]} onChange={value => changeFilter('type', value)} />
            <JournalChoice label={filterValue('status') === 'any' ? 'Request status' : pretty(filterValue('status'))} value={filterValue('status')}
              options={[{ value: 'any', label: 'All statuses' }, ...requestStatuses.map(value => ({ value, label: pretty(value) }))]} onChange={value => changeFilter('status', value)} />
          </>}
          <JournalChoice label={views.find(option => option.value === view)?.label ?? 'Journal view'} value={view} options={views}
            onChange={next => { setView(next); setSort(next === 'updated' ? 'updated' : 'newest'); table.setColumnFilters([]); table.setPageIndex(0) }} />
          {!requests && <JournalChoice label={sortOptions.find(option => option.value === sort)?.label ?? 'Sort by'} value={sort} options={sortOptions}
            onChange={next => { setSort(next); table.setPageIndex(0) }} />}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        {!requests && <Button variant="outline" size="sm" className={toolbarButton} onClick={() => setDialog('filter')}>
          <ListFilter /> Filters{columnFilters.length > 0 && <Badge variant="secondary">{columnFilters.length}</Badge>}
        </Button>}
        <div className="flex items-center rounded-md border bg-background p-1 shadow-sm" role="group" aria-label="Journal layout">
          {([{ mode: 'table', icon: List }, { mode: 'card', icon: LayoutGrid }] as const).map(({ mode, icon: Icon }) =>
            <Button key={mode} variant="ghost" size="icon" className={'size-7 ' + (viewMode === mode ? 'bg-muted shadow-sm' : 'hover:bg-transparent')}
              aria-label={mode === 'table' ? 'Table view' : 'Card view'} aria-pressed={viewMode === mode} onClick={() => setViewMode(mode)}><Icon /></Button>)}
        </div>
      </div>
    </CardContent>

    <CardContent className="h-fit min-w-0 px-4 sm:px-5">
      {loading ? <div role="status" className="flex flex-col items-center justify-center gap-2 py-10 text-xs font-semibold text-muted-foreground">
        <span aria-hidden="true" className="size-8 animate-spin rounded-full border-4 border-muted border-t-chart-2" />Updating journal grid…
      </div> : error ? <div role="alert" className="p-4 text-center text-sm text-destructive">
        {error} <Button variant="ghost" size="sm" onClick={() => setRetry(value => value + 1)}>Retry</Button>
      </div> : viewMode === 'table' ? <div className="overflow-hidden rounded-lg border bg-card">
        <div className="scrollbar-gradient max-h-[600px] overflow-auto" tabIndex={0} role="region" aria-label={requests ? 'Journal requests table' : 'Journal table'}>
          <Table className={requests ? 'relative min-w-[36rem]' : 'relative min-w-[52rem]'} aria-label={requests ? 'Journal requests' : 'Journals'}>
            <TableHeader className="sticky top-0 z-10 bg-muted">
              {table.getHeaderGroups().map(group => <TableRow key={group.id}>
                {group.headers.map(header => <TableHead key={header.id} className="h-10 text-xs font-bold text-foreground">
                  {flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>)}
              </TableRow>)}
            </TableHeader>
            <TableBody>
              {!displayedRows.length ? <TableRow><TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {requests ? 'No requests in this view.' : 'No journals match this view.'}
              </TableCell></TableRow> : displayedRows.map(row => <TableRow key={row.id}>
                {row.getVisibleCells().map(cell => <TableCell key={cell.id} className="py-2.5 text-xs">
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>)}
              </TableRow>)}
            </TableBody>
          </Table>
        </div>
      </div> : !displayedRows.length ? <p className="rounded-md border p-8 text-center text-sm text-muted-foreground">
        {requests ? 'No requests in this view.' : 'No journals match this view.'}
      </p> : <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {displayedRows.map(({ id, original }) => <article key={id} className="group relative flex min-w-0 flex-col justify-between overflow-hidden rounded-xl border bg-muted p-5 shadow-sm transition-shadow hover:shadow-2xl">
          <div className="absolute top-3 right-3"><JournalRowActions row={original} onOpen={onOpen} /></div>
          <div className="space-y-4">
            <div className="pr-8">
              {original.kind === 'record' ? <JournalStatus row={original.journal} /> : <Badge variant="outline">{pretty(original.request.status)}</Badge>}
            </div>
            <div className="space-y-1">
              <h2 className="line-clamp-2 text-sm leading-tight font-bold break-words">{rowTitle(original)}</h2>
              <p className="line-clamp-2 text-xs break-words text-muted-foreground">
                {original.kind === 'record' ? original.journal.journalName : pretty(original.request.upgradeTarget ?? original.request.type)}
              </p>
            </div>
            <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
              {original.kind === 'record' && <span className="flex items-center gap-1.5"><Users className="size-3.5" />{original.journal.authors.length} Authors</span>}
              <span className="flex items-center gap-1.5"><Calendar className="size-3.5" />{createdDate(original)}</span>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            {original.kind === 'record' && <p title={original.journal.doi ?? undefined} className="max-w-full truncate text-xs text-muted-foreground">{original.journal.doi ?? 'No DOI'}</p>}
            <Button variant="ghost" size="sm" className="ml-auto h-8 bg-accent text-xs hover:bg-accent/80" onClick={() => onOpen(journalId(original), original.kind === 'request' ? original.request.id : undefined)}>View Details</Button>
          </div>
        </article>)}
      </div>}
    </CardContent>

    <CardFooter className="flex flex-col-reverse items-center justify-between gap-3 border-t px-4 py-3 sm:flex-row sm:px-5">
      <span className="text-xs text-muted-foreground">Showing {ready ? start : 0} to {ready ? end : 0} of {ready ? total : 0}</span>
      <nav className="flex flex-wrap items-center justify-center gap-4" aria-label="Journal pages">
        <div className="flex items-center gap-2">
          <span className="hidden text-xs font-semibold text-muted-foreground sm:block">Rows per page</span>
          <Select value={String(pagination.pageSize)} disabled={!ready}
            onValueChange={value => table.setPagination({ pageIndex: 0, pageSize: Number(value) })}>
            <SelectTrigger className="h-8 w-16 bg-accent" aria-label="Rows per page"><SelectValue /></SelectTrigger>
            <SelectContent side="top">{[5, 10, 20, 30, 50].map(size => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <Button size="icon" variant="outline" className="size-8 bg-accent" aria-label="Previous page" disabled={!ready || !table.getCanPreviousPage()} onClick={() => table.previousPage()}><ChevronLeft /></Button>
          <span className="text-xs font-semibold text-muted-foreground">Page {pagination.pageIndex + 1} of {pageCount}</span>
          <Button size="icon" variant="outline" className="size-8 bg-accent" aria-label="Next page" disabled={!ready || !table.getCanNextPage()} onClick={() => table.nextPage()}><ChevronRight /></Button>
        </div>
      </nav>
    </CardFooter>

    {dialog === 'filter' && <JournalFiltersDialog filters={columnFilters} fixed={viewFilters} allowDeleted={role === 'SUPERADMIN'} onClose={() => setDialog(null)}
      onApply={filters => { table.setColumnFilters(filters); table.setPageIndex(0); setDialog(null) }} />}
    <Dialog open={dialog === 'export'} onOpenChange={open => { if (!open && !exporting) setDialog(null) }}>
      <DialogContent className="max-w-2xl" showCloseButton={!exporting}>
        <DialogHeader className="pb-4">
          <DialogTitle className="flex items-center gap-2"><FileDown className="size-5" />Export journals</DialogTitle>
          <DialogDescription>Download the current page or all journals matching your search and filters.</DialogDescription>
        </DialogHeader>
        <div className="space-y-6 py-4">
          <div className="grid gap-2">
            <label className="text-sm font-medium" htmlFor="journal-export-scope">Export scope</label>
            <Select value={exportMode} disabled={exporting} onValueChange={value => setExportMode(value === 'page' ? 'page' : 'all')}>
              <SelectTrigger id="journal-export-scope" className="w-full"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value="all">All matching journals</SelectItem><SelectItem value="page" disabled={!rows.length}>Current page</SelectItem></SelectContent>
            </Select>
          </div>
          <div className="space-y-2 rounded-lg bg-muted p-4">
            <h2 className="text-sm font-semibold">Export summary</h2>
            <p className="text-sm text-muted-foreground">
              {exportMode === 'page' ? rows.length : total} journal records in {views.find(option => option.value === view)?.label ?? 'this view'}.
            </p>
          </div>
        </div>
        <DialogFooter className="flex-row pt-4">
          <Button variant="outline" className="flex-1" disabled={exporting} onClick={() => setDialog(null)}>Cancel</Button>
          <Button className="flex-1" disabled={exporting} onClick={() => void download(exportMode)}>
            {exporting && <Loader2 className="animate-spin" />}{exporting ? 'Exporting…' : 'Export CSV'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </Card>
}
