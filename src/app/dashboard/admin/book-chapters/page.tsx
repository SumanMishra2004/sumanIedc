import { redirect } from 'next/navigation'

export default async function Page({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(await searchParams)) {
    if (typeof value === 'string') query.set(key === 'id' ? 'paper' : key, value)
  }
  redirect('/dashboard/book-chapters/manage' + (query.size ? '?' + query : ''))
}
