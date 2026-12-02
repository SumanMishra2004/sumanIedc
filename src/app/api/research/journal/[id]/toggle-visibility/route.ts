import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getJournalWithAuthors } from '@/lib/research/journalHelpers'

export async function PATCH(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    if (!['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(user.role)) {
      return NextResponse.json(
        { error: 'Only editors and admins can change journal visibility' },
        { status: 403 }
      )
    }

    const { id: journalId } = await params
    const journal = await getJournalWithAuthors(journalId)
    if (!journal) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    const updatedJournal = await prisma.journalPaper.update({
      where: { id: journalId },
      data: { isPublic: !journal.isPublic },
      include: {
        studentAuthors: { include: { user: true } },
        facultyAuthors: { include: { user: true } },
        journalDetails: true,
      },
    })

    return NextResponse.json({
      journal: updatedJournal,
      message: `Journal is now ${updatedJournal.isPublic ? 'public' : 'private'}`,
    })
  } catch (error) {
    console.error('Error toggling journal visibility:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
