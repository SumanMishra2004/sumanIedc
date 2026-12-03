import { redirect } from 'next/navigation'
import { journalDeskPath } from '@/lib/research/journal-access'

export default async function LegacyJournalManagementPage({ searchParams }: {
  searchParams: Promise<{ paper?: string; view?: string; section?: string }>
}) {
  const { paper, view, section } = await searchParams
  const query = new URLSearchParams()
  if (typeof paper === 'string') query.set('paper', paper)
  if (typeof view === 'string') query.set('view', view)
  if (typeof section === 'string') query.set('section', section)
  redirect(journalDeskPath + (query.size ? '?' + query : ''))
}
