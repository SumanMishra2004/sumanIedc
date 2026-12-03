import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { canAccessJournalDesk, journalDeskPath } from '@/lib/research/journal-access'
import { getJournalDashboardActor } from '@/lib/research/journal-dashboard'
import { objectId } from '@/lib/validations/journal-workflow'
import JournalWorkspace from '@/components/journal/JournalWorkspace'

export default async function JournalManagementPage({ searchParams }: {
  searchParams: Promise<{ paper?: string; view?: string; section?: string }>
}) {
  const session = await auth()
  if (!session?.user?.id) redirect('/auth/signin?callbackUrl=' + encodeURIComponent(journalDeskPath))
  const actor = await getJournalDashboardActor(session.user.id)
  if (!actor || !canAccessJournalDesk(actor.role)) redirect('/dashboard/journal')
  const { paper, view, section } = await searchParams
  const initial = objectId.safeParse(paper)
  const showAnalytics = actor.role === 'ADMIN' || actor.role === 'SUPERADMIN' && section === 'analytics' && !initial.success
  return <JournalWorkspace key={[actor.role, view, paper, showAnalytics].join(':')} actor={actor} initialId={initial.data}
    initialView={view ?? (actor.role === 'EDITOR' ? 'editorial' : undefined)} staffPage showAnalytics={showAnalytics} />
}
