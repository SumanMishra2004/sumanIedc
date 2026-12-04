'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowDownRight, ArrowUpRight, BookOpen, ChartNoAxesCombined, ClipboardCheck, FileCheck2, FileText, Globe, History, LibraryBig, ListChecks, ShieldCheck, Trash2, UserRoundCheck } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent } from '@/components/ui/chart'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { chapterDeskPath } from '@/lib/research/chapter-access'
import { chapterFetch } from '@/lib/research/chapter-client'
import type { chapterAnalytics, chapterStats } from '@/lib/research/chapter-queries'
import { pretty } from './ChapterWorkflowForm'

type Stats = Awaited<ReturnType<typeof chapterStats>>
type Analytics = Awaited<ReturnType<typeof chapterAnalytics>>
type StaffRole = 'ADMIN' | 'EDITOR' | 'SUPERADMIN'

const staffCopy = {
  EDITOR: { title: 'Book Chapter editorial desk', description: 'Review PI-verified submissions, handle author requests, and manage publication.', icon: ClipboardCheck },
  ADMIN: { title: 'Book Chapter analytics', description: 'Monitor publication, review, and request activity across the institution.', icon: ChartNoAxesCombined },
  SUPERADMIN: { title: 'Book Chapter management', description: 'Manage the editorial workflow, review contribution activity, and recover deleted records.', icon: ShieldCheck },
}

const metrics = [
  { label: 'Active chapters', value: 'total', view: 'default', icon: LibraryBig },
  { label: 'Published', value: 'published', view: 'published', icon: Globe },
  { label: 'Unpublished', value: 'unpublished', view: 'unpublished', icon: FileText },
  { label: 'Awaiting PI', value: 'piPending', view: 'awaitingPi', icon: UserRoundCheck },
  { label: 'Editorial queue', value: 'editorialQueue', view: 'editorial', icon: ClipboardCheck },
  { label: 'Open author requests', value: 'requestCount', view: 'queue', icon: ListChecks },
  { label: 'Approved', value: 'approved', view: 'approved', icon: FileCheck2 },
  { label: 'Changes requested', value: 'requestedChanges', view: 'changes', icon: ArrowDownRight },
  { label: 'Rejected', value: 'rejected', view: 'rejected', icon: BookOpen },
  { label: 'Legacy records', value: 'legacy', view: 'legacy', icon: History },
  { label: 'Deleted', value: 'deleted', view: 'deleted', icon: Trash2 },
] as const

const chartConfig = {
  created: { label: 'Records created', color: 'var(--chart-1)' },
  published: { label: 'Publication events', color: 'var(--chart-2)' },
  requests: { label: 'Requests filed', color: 'var(--chart-4)' },
}

const monthLabel = new Intl.DateTimeFormat(undefined, { month: 'short', timeZone: 'UTC' })
const fullMonth = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric', timeZone: 'UTC' })
const rangeLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeZone: 'UTC' })
function monthDate(period: string) { return new Date(period + '-01T00:00:00Z') }

const queueHref = (view: string) => chapterDeskPath + '?view=' + view + '#chapter-records'

function StaffAnalytics({ refresh, individual }: { refresh: number; individual: boolean }) {
  const [months, setMonths] = useState('6')
  const [retry, setRetry] = useState(0)
  const [result, setResult] = useState<{ key: string; data?: Analytics; error?: string } | null>(null)
  const key = [months, retry, refresh].join('/')
  const analytics = result?.key === key ? result.data : undefined
  const error = result?.key === key ? result.error : undefined

  useEffect(() => {
    const controller = new AbortController()
    void chapterFetch<Analytics>('/api/admin/book-chapters/analytics?months=' + months, { signal: controller.signal })
      .then(response => { if (!controller.signal.aborted) setResult({ key, data: response.data }) })
      .catch(problem => { if (!controller.signal.aborted) setResult({ key, error: problem instanceof Error ? problem.message : 'Could not load chapter activity.' }) })
    return () => controller.abort()
  }, [key, months])

  return <section className="space-y-4" aria-labelledby="chapter-activity">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 id="chapter-activity" className="text-xl font-semibold tracking-tight">Chapter activity</h2>
        <p className="mt-1 text-sm text-muted-foreground">{analytics ? rangeLabel.formatRange(new Date(analytics.from), new Date(analytics.through)) + ' (UTC)' : 'Monthly activity by date range'}</p>
      </div>
      <Select value={months} onValueChange={setMonths}>
        <SelectTrigger className="w-40 bg-background" aria-label="Activity date range"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="3">Last 3 months</SelectItem><SelectItem value="6">Last 6 months</SelectItem><SelectItem value="12">Last 12 months</SelectItem>
        </SelectContent>
      </Select>
    </div>
    {error ? <Card className="p-5 text-sm"><p role="alert">{error} <Button variant="outline" size="sm" onClick={() => setRetry(value => value + 1)}>Retry</Button></p></Card>
      : !analytics ? <Skeleton className="h-72 w-full" aria-label="Loading activity" role="status" />
      : <>
        <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Card className="min-w-0">
            <CardHeader>
              <CardTitle>Publication and request trends</CardTitle>
              <CardDescription>Counts of records created, publication events, and requests filed per month.</CardDescription>
            </CardHeader>
            <CardContent className="min-w-0 px-3 sm:px-6">
              {analytics.timeline.some(row => row.created || row.published || row.requests) ? <>
                <ChartContainer config={chartConfig} className="h-64 w-full">
                  <BarChart data={analytics.timeline} accessibilityLayer margin={{ left: -16, right: 8 }}>
                    <CartesianGrid vertical={false} />
                    <XAxis dataKey="period" tickFormatter={period => monthLabel.format(monthDate(period))} tickLine={false} axisLine={false} />
                    <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                    <ChartTooltip content={<ChartTooltipContent labelFormatter={(_, payload) => payload?.[0]?.payload?.period ? fullMonth.format(monthDate(payload[0].payload.period)) : ''} />} />
                    <ChartLegend content={<ChartLegendContent />} />
                    <Bar dataKey="created" fill="var(--color-created)" radius={3} />
                    <Bar dataKey="published" fill="var(--color-published)" radius={3} />
                    <Bar dataKey="requests" fill="var(--color-requests)" radius={3} />
                  </BarChart>
                </ChartContainer>
                <details className="mt-4 rounded-md border p-3 text-sm">
                  <summary className="cursor-pointer font-medium">View monthly counts</summary>
                  <ul className="mt-2 divide-y">
                    {analytics.timeline.map(row => <li className="flex flex-wrap justify-between gap-1 py-2" key={row.period}>
                      <span>{fullMonth.format(monthDate(row.period))}</span><span className="text-muted-foreground">{row.created} created · {row.published} published · {row.requests} requests</span>
                    </li>)}
                  </ul>
                </details>
              </> : <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">No chapter activity in this period.</p>}
            </CardContent>
          </Card>
          <Card className="min-w-0">
            <CardHeader><CardTitle>Author request outcomes</CardTitle><CardDescription>Current statuses of requests filed during this period.</CardDescription></CardHeader>
            <CardContent>
              {analytics.requests.length ? <ul className="max-h-72 divide-y overflow-y-auto">
                {analytics.requests.map(row => <li key={row.type + row.status} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <span>{pretty(row.type)} <span className="text-muted-foreground">· {pretty(row.status)}</span></span>
                  <strong className="tabular-nums">{row.count}</strong>
                </li>)}
              </ul> : <p className="text-sm text-muted-foreground">No requests filed in this period.</p>}
            </CardContent>
          </Card>
        </div>
        {individual && analytics.individual && <div className="grid gap-4 xl:grid-cols-3">
          {['Student', 'Faculty'].map(group => {
            const rows = analytics.individual?.contributions.filter(row => row.group === group) ?? []
            return <Card key={group} className="min-w-0">
              <CardHeader><CardTitle>{group} contributions</CardTitle><CardDescription>Top linked authorships on active chapters across all time.</CardDescription></CardHeader>
              <CardContent><ActivityList rows={rows.map(row => ({ name: row.name, description: pretty(row.role), count: row.count }))} /></CardContent>
            </Card>
          })}
          <Card className="min-w-0">
            <CardHeader><CardTitle>Editorial workload</CardTitle><CardDescription>Decisions recorded during the selected period.</CardDescription></CardHeader>
            <CardContent><ActivityList rows={analytics.individual.editorial} /></CardContent>
          </Card>
        </div>}
      </>}
  </section>
}

function ActivityList({ rows }: { rows: { name: string; description?: string; count: number }[] }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No matching activity.</p>
  return <ul className="max-h-72 divide-y overflow-y-auto">
    {rows.map((row, index) => <li key={index} className="flex items-center justify-between gap-3 py-2.5 text-sm">
      <span className="min-w-0 wrap-anywhere">{row.name}{row.description && <span className="block text-xs text-muted-foreground">{row.description}</span>}</span>
      <strong className="tabular-nums">{row.count}</strong>
    </li>)}
  </ul>
}

export default function ChapterStaffOverview({ role, refresh, initialView, showAnalytics }: {
  role: StaffRole; refresh: number; initialView?: string; showAnalytics: boolean
}) {
  const { title, description, icon: Icon } = staffCopy[role]
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void chapterFetch<Stats>('/api/admin/book-chapters/stats', { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) { setStats(result.data); setError('') } })
      .catch(problem => { if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : 'Could not load chapter totals.') })
    return () => controller.abort()
  }, [refresh, retry])

  const isAdmin = role === 'ADMIN'
  const analytics = isAdmin || showAnalytics
  const tiles = metrics.filter(metric => (analytics ? ['total', 'published', 'unpublished', 'requestCount'] : ['piPending', 'editorialQueue', 'requestCount', 'published']).includes(metric.value))
  const secondary = metrics.filter(metric => !tiles.includes(metric) && (metric.value !== 'deleted' || role === 'SUPERADMIN'))

  return <>
    <header className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3 sm:gap-4">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground sm:size-12"><Icon className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="text-2xl leading-tight font-bold tracking-tight sm:text-3xl">{title}</h1>
            <p className="mt-1 max-w-xl text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        {!analytics && <Button asChild variant="outline" size="sm"><Link href={queueHref('updated')}><History /> Recently updated</Link></Button>}
      </div>
      {role === 'SUPERADMIN' && <nav className="flex flex-wrap items-center gap-2 border-b pb-3" aria-label="Chapter management sections">
        <Button asChild size="sm" variant={!analytics && initialView !== 'deleted' ? 'secondary' : 'ghost'}>
          <Link href={chapterDeskPath} aria-current={!analytics && initialView !== 'deleted' ? 'page' : undefined}><LibraryBig /> Records</Link>
        </Button>
        <Button asChild size="sm" variant={analytics ? 'secondary' : 'ghost'}>
          <Link href={chapterDeskPath + '?section=analytics'} aria-current={analytics ? 'page' : undefined}><ChartNoAxesCombined /> Analytics</Link>
        </Button>
        <Button asChild size="sm" variant={!analytics && initialView === 'deleted' ? 'secondary' : 'ghost'}>
          <Link href={queueHref('deleted')} aria-current={!analytics && initialView === 'deleted' ? 'page' : undefined}><Trash2 /> Deleted records</Link>
        </Button>
      </nav>}
    </header>

    <section aria-label="Current chapter counts" className="space-y-3">
      {error && <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-foreground">{error} <Button variant="outline" size="sm" onClick={() => setRetry(value => value + 1)}>Retry</Button></p>}
      {(!error || stats) && <>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {tiles.map(({ label, value, view, icon: MetricIcon }) => {
            const content = <>
              <span className="flex items-start justify-between gap-1.5 text-sm font-medium text-muted-foreground">
                {label}<MetricIcon className="size-4 shrink-0 text-primary" />
              </span>
              <span className="mt-2 flex min-h-8 items-center justify-between gap-2 text-2xl leading-none font-semibold tracking-tight tabular-nums">
                {stats ? stats[value].toLocaleString() : <Skeleton className="h-6 w-9" aria-label="Loading count" />}
                {!isAdmin && <ArrowUpRight className="size-3.5 text-muted-foreground" />}
              </span>
            </>
            return <Card className="gap-0 rounded-lg py-0" key={view}>
              {isAdmin ? <div className="p-3 sm:p-4">{content}</div> :
                <Link href={queueHref(view)} className="block flex-1 rounded-lg p-3 transition-colors hover:bg-accent/55 focus-visible:outline-2 focus-visible:outline-ring sm:p-4">{content}</Link>}
            </Card>
          })}
        </div>
        {stats && <ul className="flex flex-wrap items-center gap-2">
          {secondary.map(({ label, view, value }) => <li key={view}>
            {isAdmin ? <span className="inline-flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs font-medium"><span className="text-muted-foreground">{label}</span><span className="tabular-nums">{stats[value]}</span></span> :
              <Link href={queueHref(view)} className="inline-flex items-center gap-2 rounded-md border bg-card px-2.5 py-1.5 text-xs font-medium transition-colors hover:bg-accent" aria-current={initialView === view && !analytics ? 'location' : undefined}>
                <span>{label}</span><span className="text-muted-foreground tabular-nums">{stats[value]}</span>
              </Link>}
          </li>)}
        </ul>}
      </>}
    </section>
    {analytics && <StaffAnalytics refresh={refresh} individual={role === 'SUPERADMIN'} />}
  </>
}
