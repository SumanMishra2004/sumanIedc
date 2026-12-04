import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import { canAccessChapterDesk, chapterDeskPath } from '@/lib/research/chapter-access'
import { getChapterDashboardActor } from '@/lib/research/chapter-dashboard'
import { objectId } from '@/lib/validations/chapter-workflow'
import ChapterWorkspace from '@/components/chapter/ChapterWorkspace'

export default async function ChapterManagementPage({ searchParams }: {
  searchParams: Promise<{ paper?: string; request?: string; view?: string; section?: string }>
}) {
  const session = await auth()
  if (!session?.user?.id) redirect('/auth/signin?callbackUrl=' + encodeURIComponent(chapterDeskPath))
  const actor = await getChapterDashboardActor(session.user.id)
  if (!actor || !canAccessChapterDesk(actor.role)) redirect('/dashboard/book-chapters')
  const { paper, request, view, section } = await searchParams
  const initial = objectId.safeParse(paper)
  const showAnalytics = actor.role === 'ADMIN' || actor.role === 'SUPERADMIN' && section === 'analytics' && !initial.success
  return <ChapterWorkspace key={[actor.role, view, paper, request, showAnalytics].join(':')} actor={actor} initialId={initial.data} initialRequest={objectId.safeParse(request).data}
    initialView={view ?? (actor.role === 'EDITOR' ? 'editorial' : undefined)} staffPage showAnalytics={showAnalytics} />
}
