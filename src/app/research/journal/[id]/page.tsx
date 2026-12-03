import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { publicJournals } from '@/lib/research/journal-queries'
import { objectId } from '@/lib/validations/journal-workflow'

export const dynamic = 'force-dynamic'
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })

export default async function PublishedJournalPage({ params }: { params: Promise<{ id: string }> }) {
  const input = objectId.safeParse((await params).id)
  if (!input.success) notFound()
  const { data: [paper] } = await publicJournals({ sort: 'newest', page: 1, limit: 1 }, input.data)
  if (!paper) notFound()

  const { snapshot } = paper
  const metadata = [
    ['Journal', snapshot.venue.journalName], ['Publisher', snapshot.venue.publisher], ['ISSN', snapshot.venue.issn],
    ['DOI', snapshot.doi], ['Indexing', snapshot.venue.indexing.replaceAll('_', ' ')], ['Impact factor', snapshot.venue.impactFactor],
    ['Published version', paper.version],
  ] as const

  return <main className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-linear-to-br from-primary/12 via-background to-background">
      <div className="mx-auto max-w-7xl space-y-5 px-4 py-8 sm:px-6 sm:py-12 lg:px-8">
        <Button asChild variant="outline" size="sm"><Link href="/research/journal"><ArrowLeft /> Journal publications</Link></Button>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary" className="max-w-full truncate">{snapshot.venue.journalName}</Badge>
          {snapshot.publicationDate && <time className="text-sm text-muted-foreground" dateTime={snapshot.publicationDate}>{date.format(new Date(snapshot.publicationDate))}</time>}
        </div>
        <h1 className="max-w-5xl text-3xl font-bold tracking-tight wrap-anywhere sm:text-5xl">{snapshot.title}</h1>
        {!!snapshot.authors.length && <p className="max-w-4xl text-sm wrap-anywhere text-muted-foreground sm:text-base">{snapshot.authors.map(author => author.name).join(', ')}</p>}
        {snapshot.paperLink && <Button asChild><a href={snapshot.paperLink} rel="noreferrer">Read publication <ExternalLink /></a></Button>}
      </div>
    </header>
    <div className="mx-auto grid max-w-7xl items-start gap-4 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)] lg:px-8">
      {snapshot.abstract || snapshot.keywords.length ? <Card className="min-w-0">
        {snapshot.abstract && <><CardHeader><CardTitle>Abstract</CardTitle></CardHeader>
          <CardContent><p className="leading-relaxed wrap-anywhere whitespace-pre-wrap">{snapshot.abstract}</p></CardContent></>}
        {!!snapshot.keywords.length && <CardContent><h2 className="mb-2 text-sm font-semibold">Keywords</h2>
          <div className="flex flex-wrap gap-2">{[...new Set(snapshot.keywords)].map(keyword => <Badge key={keyword} variant="secondary" className="max-w-full truncate">{keyword}</Badge>)}</div>
        </CardContent>}
      </Card> : null}
      <Card className="min-w-0">
        <CardHeader><CardTitle>Publication details</CardTitle></CardHeader>
        <CardContent><dl className="grid gap-3 text-sm">
          {metadata.map(([label, value]) => value != null && value !== '' && <div key={label} className="grid grid-cols-[minmax(5.5rem,1fr)_minmax(0,2fr)] gap-3">
            <dt className="text-muted-foreground">{label}</dt><dd className="font-medium wrap-anywhere">{value}</dd>
          </div>)}
        </dl></CardContent>
      </Card>
    </div>
  </main>
}
