import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import JournalWorkspace from '@/components/journal/JournalWorkspace'
import { journalDeskPath } from '@/lib/research/journal-access'
import { getJournalDashboardActor } from '@/lib/research/journal-dashboard'
import { objectId } from '@/lib/validations/journal-workflow'

export default async function JournalPage({ searchParams }: { searchParams: Promise<{ paper?: string; request?: string; view?: string }> }) {
  const session = await auth()
  if (!session?.user?.id) redirect('/auth/signin')
  const actor = await getJournalDashboardActor(session.user.id)
  if (!actor) redirect('/auth/signin')
  if (actor.role === 'ADMIN') redirect(journalDeskPath)
  const { paper, request, view } = await searchParams
  const initial = objectId.safeParse(paper)
  return <JournalWorkspace key={[view, paper, request].join(':')} actor={actor} initialId={initial.data} initialRequest={objectId.safeParse(request).data} initialView={view} />
}
