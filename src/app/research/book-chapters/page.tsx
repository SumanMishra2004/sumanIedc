import Link from 'next/link'
import type { Metadata } from 'next'
import { ArrowLeft, ArrowRight, BookOpen, Search } from 'lucide-react'
import { z } from 'zod'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardFooter, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { publicChapters } from '@/lib/research/chapter-queries'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = {
  title: 'Chapter Publications | IEDC Research Lab',
  description: 'Explore published research papers from the IEDC research community.',
}
const filters = z.object({
  query: z.string().trim().max(150).default(''),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  sort: z.enum(['newest', 'oldest', 'title']).default('newest'),
})
const date = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' })

export default async function ChapterPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const result = filters.safeParse(await searchParams)
  const input = result.success ? result.data : filters.parse({})
  const { data, meta } = await publicChapters({ ...input, limit: 12 })

  return <main className="min-h-screen bg-background text-foreground">
    <header className="border-b bg-linear-to-br from-primary/12 via-background to-background">
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6 md:py-16 lg:px-8">
        <div className="mb-4 grid size-12 place-items-center rounded-xl border border-primary/25 bg-primary/10"><BookOpen className="size-6" /></div>
        <h1 className="text-3xl font-bold tracking-tight sm:text-5xl">Chapter publications</h1>
        <p className="mt-3 max-w-lg text-sm text-muted-foreground sm:text-base">Explore published research from the IEDC community.</p>
      </div>
    </header>

    <div className="mx-auto max-w-7xl space-y-6 px-4 py-6 sm:px-6 lg:px-8">
      <form action="/research/book-chapters" className="grid items-end gap-3 rounded-xl border bg-card p-4 shadow-sm sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <label className="grid min-w-0 gap-2 text-sm font-medium">Search publications
          <span className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input name="query" className="bg-background pl-9" defaultValue={input.query} maxLength={150} placeholder="Title, DOI or venue" />
          </span>
        </label>
        <label className="grid gap-2 text-sm font-medium">Sort by
          <select className="h-9 rounded-md border bg-background px-3 text-sm" name="sort" defaultValue={input.sort}>
            <option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title A to Z</option>
          </select>
        </label>
        <Button type="submit">Search</Button>
      </form>

      <p className="text-sm text-muted-foreground">{meta.total.toLocaleString()} {meta.total === 1 ? 'publication' : 'publications'}{input.query && ' matching “' + input.query + '”'}</p>
      {data.length ? <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {data.map(({ id, snapshot }) => <li key={id} className="min-w-0">
          <Card className="h-full gap-4 transition-colors hover:border-primary/50">
            <CardHeader className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="secondary" className="max-w-full truncate">{snapshot.venue.bookTitle || snapshot.venue.publisher || "Book chapter"}</Badge>
                {snapshot.publicationDate && <time dateTime={snapshot.publicationDate} className="text-xs text-muted-foreground">{date.format(new Date(snapshot.publicationDate))}</time>}
              </div>
              <h2 className="text-lg leading-tight font-semibold wrap-anywhere"><Link className="hover:underline" href={'/research/book-chapters/' + id}>{snapshot.title}</Link></h2>
              {!!snapshot.authors.length && <p className="line-clamp-2 text-sm text-muted-foreground">{snapshot.authors.map(author => author.name).join(', ')}</p>}
            </CardHeader>
            {snapshot.abstract && <CardContent><p className="line-clamp-3 text-sm leading-relaxed text-muted-foreground">{snapshot.abstract}</p></CardContent>}
            <CardFooter className="mt-auto pt-1"><Button asChild variant="outline" size="sm"><Link href={'/research/book-chapters/' + id}>View publication <ArrowRight /></Link></Button></CardFooter>
          </Card>
        </li>)}
      </ul> : <div className="rounded-xl border border-dashed bg-card p-8 text-center">
        <h2 className="font-semibold">{input.query ? 'No matching publications' : 'No publications on this page'}</h2>
        {(input.query || input.page > 1) && <Button asChild variant="outline" size="sm" className="mt-3"><Link href="/research/book-chapters">Browse all publications</Link></Button>}
      </div>}
      {meta.totalPages > 1 && input.page <= meta.totalPages && <nav aria-label="Publication pages" className="flex flex-wrap items-center justify-center gap-3">
        {meta.hasPreviousPage && <Button asChild variant="outline" size="sm"><Link href={{ pathname: '/research/book-chapters', query: { ...input, page: input.page - 1 } }}><ArrowLeft /> Previous</Link></Button>}
        <span className="text-sm text-muted-foreground">Page {input.page} of {meta.totalPages}</span>
        {meta.hasNextPage && <Button asChild variant="outline" size="sm"><Link href={{ pathname: '/research/book-chapters', query: { ...input, page: input.page + 1 } }}>Next <ArrowRight /></Link></Button>}
      </nav>}
    </div>
  </main>
}
