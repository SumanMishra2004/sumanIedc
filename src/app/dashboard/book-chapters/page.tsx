import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'
import ChapterWorkspace from '@/components/chapter/ChapterWorkspace'
import { chapterDeskPath } from '@/lib/research/chapter-access'
import { getChapterDashboardActor } from '@/lib/research/chapter-dashboard'
import { objectId } from '@/lib/validations/chapter-workflow'

export default async function ChapterPage({ searchParams }: { searchParams: Promise<{ paper?: string; id?: string; request?: string; view?: string }> }) {
  const session = await auth()
  if (!session?.user?.id) redirect('/auth/signin')
  const actor = await getChapterDashboardActor(session.user.id)
  if (!actor) redirect('/auth/signin')
  if (actor.role === 'ADMIN') redirect(chapterDeskPath)
  const { paper, id, request, view } = await searchParams
  const initial = objectId.safeParse(paper ?? id)
  return <ChapterWorkspace key={[view, paper, request].join(':')} actor={actor} initialId={initial.data} initialRequest={objectId.safeParse(request).data} initialView={view} />
}
