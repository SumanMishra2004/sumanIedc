import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import {
  getJournalWithAuthors,
  canResubmitJournal,
  canTransitionToStatus,
  getNotificationRecipients,
  createNotificationMessage,
} from '@/lib/research/journalHelpers'
import { TeacherStatus } from '@prisma/client'

export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    const { id: journalId } = await params

    const journal = await getJournalWithAuthors(journalId)
    if (!journal) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    if (!canResubmitJournal(journal, user.id, user.role)) {
      return NextResponse.json(
        { error: 'Only journal authors can resubmit, and the journal must be in UPDATE status' },
        { status: 403 }
      )
    }

    const transition = canTransitionToStatus(
      journal.teacherStatus,
      TeacherStatus.UPLOADED,
      user.role
    )
    if (!transition.allowed) {
      return NextResponse.json(
        { error: transition.reason ?? 'Cannot resubmit journal' },
        { status: 400 }
      )
    }

    const updatedJournal = await prisma.journalPaper.update({
      where: { id: journalId },
      data: { teacherStatus: TeacherStatus.UPLOADED, updateComment: null },
      include: {
        studentAuthors: { include: { user: true } },
        facultyAuthors: { include: { user: true } },
      },
    })

    // Notify all faculty authors
    const notif = createNotificationMessage({
      journalId: journal.id,
      journalTitle: journal.title,
      actionType: 'submitted',
      actorName: user.name ?? user.email ?? 'Author',
    })

    const recipients = getNotificationRecipients(updatedJournal as any, 'submitted', user.id)
    await Promise.all(
      recipients.map((recipientId) =>
        prisma.notification.create({
          data: {
            userId: recipientId,
            title: 'Journal Resubmitted',
            message: `${user.name ?? 'An author'} resubmitted "${journal.title}" after making the requested updates.`,
            type: 'journal_resubmitted',
            link: notif.link,
          },
        })
      )
    )

    return NextResponse.json({ journal: updatedJournal, message: 'Journal resubmitted successfully' })
  } catch (error) {
    console.error('Error resubmitting journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
