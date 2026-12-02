import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import {
  getJournalWithAuthors,
  getJournalPermissions,
  canDeleteJournal,
  getNotificationRecipients,
  createNotificationMessage,
} from '@/lib/research/journalHelpers'

const authorInclude = {
  studentAuthors: {
    include: {
      user: { select: { id: true, name: true, email: true, image: true, department: true } },
    },
  },
  facultyAuthors: {
    include: {
      user: { select: { id: true, name: true, email: true, image: true, department: true } },
    },
  },
  journalDetails: true,
} as const

// ─── GET ──────────────────────────────────────────────────────────────────────

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth()
    const { id: journalId } = await params

    const journal = await getJournalWithAuthors(journalId)
    if (!journal) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    const permissions = getJournalPermissions(
      journal,
      session?.user?.id ?? null,
      session?.user?.role ?? null
    )

    if (!permissions.canView) {
      return NextResponse.json(
        { error: 'You do not have permission to view this journal' },
        { status: 403 }
      )
    }

    // Re-fetch with full include for response
    const fullJournal = await prisma.journalPaper.findUnique({
      where: { id: journalId },
      include: authorInclude,
    })

    return NextResponse.json({ journal: fullJournal, permissions })
  } catch (error) {
    console.error('Error fetching journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── PATCH ────────────────────────────────────────────────────────────────────

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    const { id: journalId } = await params
    const body = await req.json()

    const existingJournal = await getJournalWithAuthors(journalId)
    if (!existingJournal) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    const permissions = getJournalPermissions(existingJournal, user.id, user.role)
    if (!permissions.canEdit) {
      return NextResponse.json(
        { error: 'You do not have permission to edit this journal' },
        { status: 403 }
      )
    }

    const {
      // Paper fields
      title,
      abstract,
      keywords,
      coverImage,
      documentUrl,
      publicationDate,
      doi,
      paperLink,
      volume,
      issue,
      registrationFees,
      reimbursement,
      updateComment,
      // Author updates
      studentAuthorIds,
      facultyAuthorIds,
      // JournalDetails inline update
      journalName,
      publisher,
      issn,
      scope,
      reviewType,
      accessType,
      indexing,
      quartile,
      impactFactor,
      impactFactorDate,
      publicationMode,
    } = body

    // Build paper update payload
    const paperUpdate: Record<string, unknown> = {}
    if (title !== undefined) paperUpdate.title = title
    if (abstract !== undefined) paperUpdate.abstract = abstract
    if (keywords !== undefined) paperUpdate.keywords = keywords
    if (coverImage !== undefined) paperUpdate.coverImage = coverImage
    if (documentUrl !== undefined) paperUpdate.documentUrl = documentUrl
    if (publicationDate !== undefined)
      paperUpdate.publicationDate = publicationDate ? new Date(publicationDate) : null
    if (doi !== undefined) paperUpdate.doi = doi
    if (paperLink !== undefined) paperUpdate.paperLink = paperLink
    if (volume !== undefined) paperUpdate.volume = volume
    if (issue !== undefined) paperUpdate.issue = issue
    if (registrationFees !== undefined) paperUpdate.registrationFees = registrationFees
    if (reimbursement !== undefined) paperUpdate.reimbursement = reimbursement
    if (updateComment !== undefined) paperUpdate.updateComment = updateComment

    // Build JournalDetails update payload
    const detailsUpdate: Record<string, unknown> = {}
    if (journalName !== undefined) detailsUpdate.journalName = journalName
    if (publisher !== undefined) detailsUpdate.publisher = publisher
    if (issn !== undefined) detailsUpdate.issn = issn
    if (scope !== undefined) detailsUpdate.scope = scope
    if (reviewType !== undefined) detailsUpdate.reviewType = reviewType
    if (accessType !== undefined) detailsUpdate.accessType = accessType
    if (indexing !== undefined) detailsUpdate.indexing = indexing
    if (quartile !== undefined) detailsUpdate.quartile = quartile
    if (impactFactor !== undefined) detailsUpdate.impactFactor = impactFactor
    if (impactFactorDate !== undefined)
      detailsUpdate.impactFactorDate = impactFactorDate ? new Date(impactFactorDate) : null
    if (publicationMode !== undefined) detailsUpdate.publicationMode = publicationMode

    // Handle author updates
    const canUpdateAuthors =
      ['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(user.role) ||
      existingJournal.teacherStatus !== 'PUBLISHED'

    if ((studentAuthorIds !== undefined || facultyAuthorIds !== undefined) && !canUpdateAuthors) {
      return NextResponse.json(
        { error: 'Cannot update authors of published journals' },
        { status: 403 }
      )
    }

    if (studentAuthorIds !== undefined && canUpdateAuthors) {
      await prisma.journalStudentAuthor.deleteMany({ where: { journalId } })
      if (studentAuthorIds.length > 0) {
        await prisma.journalStudentAuthor.createMany({
          data: studentAuthorIds.map((userId: string) => ({ journalId, userId })),
        })
      }
    }

    if (facultyAuthorIds !== undefined && canUpdateAuthors) {
      await prisma.journalTeacherAuthor.deleteMany({ where: { journalId } })
      if (facultyAuthorIds.length > 0) {
        await prisma.journalTeacherAuthor.createMany({
          data: facultyAuthorIds.map((userId: string) => ({ journalId, userId })),
        })
      }
    }

    // Apply JournalDetails update if needed
    if (Object.keys(detailsUpdate).length > 0) {
      await prisma.journalDetails.update({
        where: { id: existingJournal.journalDetailsId },
        data: detailsUpdate,
      })
    }

    // Apply paper update
    const updatedJournal = await prisma.journalPaper.update({
      where: { id: journalId },
      data: paperUpdate,
      include: authorInclude,
    })

    return NextResponse.json({ journal: updatedJournal })
  } catch (error) {
    console.error('Error updating journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── DELETE ───────────────────────────────────────────────────────────────────

export async function DELETE(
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

    if (!canDeleteJournal(journal, user.id, user.role)) {
      return NextResponse.json(
        { error: 'You do not have permission to delete this journal' },
        { status: 403 }
      )
    }

    await prisma.journalPaper.delete({ where: { id: journalId } })

    return NextResponse.json({ message: 'Journal deleted successfully' })
  } catch (error) {
    console.error('Error deleting journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
