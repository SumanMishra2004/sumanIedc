import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import {
  TeacherStatus,
  JournalStatus,
  JournalScope,
  JournalIndexing,
  JournalQuartile,
} from '@prisma/client'
import {
  getJournalQueryFilter,
  getNotificationRecipients,
  createNotificationMessage,
} from '@/lib/research/journalHelpers'

// ─── Shared author include ────────────────────────────────────────────────────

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

// ─── GET — list papers ────────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    const sp = req.nextUrl.searchParams

    const page = Math.max(1, parseInt(sp.get('page') ?? '1'))
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') ?? '10')))
    const skip = (page - 1) * limit
    const sortBy = sp.get('sortBy') ?? 'createdAt'
    const sortOrder = (sp.get('sortOrder') ?? 'desc') as 'asc' | 'desc'

    const baseFilter = getJournalQueryFilter(user.id, user.role)
    const where: Record<string, unknown> = { ...baseFilter }

    const teacherStatus = sp.get('teacherStatus')
    if (teacherStatus && Object.values(TeacherStatus).includes(teacherStatus as TeacherStatus))
      where.teacherStatus = teacherStatus

    const journalStatus = sp.get('journalStatus')
    if (journalStatus && Object.values(JournalStatus).includes(journalStatus as JournalStatus))
      where.journalStatus = journalStatus

    const isPublicParam = sp.get('isPublic')
    if (isPublicParam !== null && isPublicParam !== '')
      where.isPublic = isPublicParam === 'true'

    const search = sp.get('search')
    if (search) {
      const conditions = [
        { title: { contains: search, mode: 'insensitive' as const } },
        { abstract: { contains: search, mode: 'insensitive' as const } },
        { doi: { contains: search, mode: 'insensitive' as const } },
        {
          journalDetails: {
            is: {
              OR: [
                { journalName: { contains: search, mode: 'insensitive' as const } },
                { publisher: { contains: search, mode: 'insensitive' as const } },
                { issn: { contains: search, mode: 'insensitive' as const } },
              ],
            },
          },
        },
      ]
      if (where.OR) {
        where.AND = [{ OR: where.OR }, { OR: conditions }]
        delete where.OR
      } else {
        where.OR = conditions
      }
    }

    // Filters that live on JournalDetails — use nested relation filter
    const scope = sp.get('scope')
    const indexing = sp.get('indexing')
    const quartile = sp.get('quartile')
    if (
      (scope && Object.values(JournalScope).includes(scope as JournalScope)) ||
      (indexing && Object.values(JournalIndexing).includes(indexing as JournalIndexing)) ||
      (quartile && Object.values(JournalQuartile).includes(quartile as JournalQuartile))
    ) {
      const detailsFilter: Record<string, unknown> = {}
      if (scope) detailsFilter.scope = scope
      if (indexing) detailsFilter.indexing = indexing
      if (quartile) detailsFilter.quartile = quartile
      where.journalDetails = { is: detailsFilter }
    }

    const [journals, total] = await Promise.all([
      prisma.journalPaper.findMany({
        where,
        skip,
        take: limit,
        orderBy: { [sortBy]: sortOrder },
        include: authorInclude,
      }),
      prisma.journalPaper.count({ where }),
    ])

    return NextResponse.json({
      journals,
      pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
    })
  } catch (error) {
    console.error('Error fetching journals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── POST — create paper + details ───────────────────────────────────────────

export async function POST(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    if (!['STUDENT', 'FACULTY'].includes(user.role)) {
      return NextResponse.json(
        { error: 'Only students and faculty can create journals' },
        { status: 403 }
      )
    }

    const body = await req.json()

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
      // Journal detail fields (inline)
      journalDetailsId: existingDetailsId,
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
      // Authors
      studentAuthorIds = [],
      facultyAuthorIds = [],
      principalInvestigatorId,
      externalFacultyAuthors = [],
      externalStudentAuthors = [],
    } = body

    if (!title || !documentUrl) {
      return NextResponse.json(
        { error: 'Title and document are required' },
        { status: 400 }
      )
    }

    let finalStudentAuthorIds: string[] = [...studentAuthorIds]
    let finalFacultyAuthorIds: string[] = [...facultyAuthorIds]

    if (user.role === 'FACULTY') {
      if (!finalFacultyAuthorIds.includes(user.id)) finalFacultyAuthorIds.push(user.id)
    } else {
      // STUDENT
      const hasExternalFaculty =
        Array.isArray(externalFacultyAuthors) && externalFacultyAuthors.length > 0
      if (finalFacultyAuthorIds.length === 0 && !hasExternalFaculty) {
        return NextResponse.json(
          {
            error:
              'Students must select a faculty member or add at least one external faculty author',
          },
          { status: 400 }
        )
      }
      if (principalInvestigatorId) {
        const piUser = await prisma.user.findUnique({
          where: { id: principalInvestigatorId },
          select: { role: true },
        })
        if (!piUser || !['FACULTY', 'ADMIN', 'SUPERADMIN'].includes(piUser.role)) {
          return NextResponse.json(
            { error: 'Principal Investigator must be a faculty member' },
            { status: 400 }
          )
        }
        if (!finalFacultyAuthorIds.includes(principalInvestigatorId))
          finalFacultyAuthorIds.push(principalInvestigatorId)
      }
      if (!finalStudentAuthorIds.includes(user.id)) finalStudentAuthorIds.push(user.id)
    }

    // Resolve JournalDetails — use existing or create inline
    let resolvedDetailsId = existingDetailsId as string | undefined
    if (!resolvedDetailsId) {
      if (!journalName || !scope || !reviewType || !accessType || !indexing || !publicationMode) {
        return NextResponse.json(
          {
            error:
              'journalName, scope, reviewType, accessType, indexing, and publicationMode are required when not providing journalDetailsId',
          },
          { status: 400 }
        )
      }
      const details = await prisma.journalDetails.create({
        data: {
          journalName,
          publisher: publisher ?? null,
          issn: issn ?? null,
          scope,
          reviewType,
          accessType,
          indexing,
          quartile: quartile ?? 'NOT_APPLICABLE',
          impactFactor: impactFactor ?? null,
          impactFactorDate: impactFactorDate ? new Date(impactFactorDate) : null,
          publicationMode,
        },
      })
      resolvedDetailsId = details.id
    }

    const journal = await prisma.journalPaper.create({
      data: {
        title,
        abstract: abstract ?? null,
        keywords: keywords ?? [],
        coverImage: coverImage ?? null,
        documentUrl,
        publicationDate: publicationDate ? new Date(publicationDate) : null,
        doi: doi ?? null,
        paperLink: paperLink ?? null,
        volume: volume ?? null,
        issue: issue ?? null,
        registrationFees: registrationFees ?? null,
        reimbursement: reimbursement ?? null,
        journalDetailsId: resolvedDetailsId,
        teacherStatus: TeacherStatus.UPLOADED,
        journalStatus: JournalStatus.SUBMITTED,
        isPublic: false,
        studentAuthors: {
          create: finalStudentAuthorIds.map((id) => ({ userId: id })),
        },
        facultyAuthors: {
          create: finalFacultyAuthorIds.map((id) => ({ userId: id })),
        },
      },
      include: authorInclude,
    })

    // Notify faculty authors (not the creator)
    if (finalFacultyAuthorIds.some((id) => id !== user.id)) {
      const notif = createNotificationMessage({
        journalId: journal.id,
        journalTitle: journal.title,
        actionType: 'submitted',
        actorName: user.name ?? user.email ?? 'A user',
      })
      const recipients = getNotificationRecipients(journal as any, 'submitted', user.id)
      await Promise.all(
        recipients.map((recipientId) =>
          prisma.notification.create({
            data: {
              userId: recipientId,
              title: notif.title,
              message: notif.message,
              type: notif.type,
              link: notif.link,
            },
          })
        )
      )
    }

    // Handle external faculty authors
    type ExternalAuthorInput = {
      name: string
      email: string
      affiliation?: string | null
      department?: string | null
    }
    for (const ext of externalFacultyAuthors as ExternalAuthorInput[]) {
      try {
        const normEmail = ext.email.toLowerCase().trim()
        const existingUser = await prisma.user.findUnique({
          where: { email: normEmail },
          select: { id: true, role: true },
        })
        const autoAccept =
          existingUser &&
          ['FACULTY', 'EDITOR', 'ADMIN', 'SUPERADMIN'].includes(existingUser.role)

        const { randomBytes } = await import('crypto')
        const verificationToken = randomBytes(48).toString('hex')
        const tokenExpiry = new Date(Date.now() + 72 * 60 * 60 * 1000)

        const verificationRequest = await prisma.facultyVerificationRequest.create({
          data: {
            researchType: 'JOURNAL',
            researchId: journal.id,
            facultyName: ext.name,
            facultyEmail: normEmail,
            affiliation: ext.affiliation ?? null,
            department: ext.department ?? null,
            verificationToken,
            tokenExpiry,
            status: autoAccept ? 'ACCEPTED' : 'PENDING',
            tokenUsed: autoAccept ? true : false,
            verifiedAt: autoAccept ? new Date() : null,
            requestedById: user.id,
            linkedFacultyId: autoAccept && existingUser ? existingUser.id : null,
          },
        })

        await prisma.journalTeacherAuthor.create({
          data: {
            journalId: journal.id,
            userId: autoAccept && existingUser ? existingUser.id : null,
            verificationStatus: autoAccept ? 'ACCEPTED' : 'PENDING',
            verificationRequestId: verificationRequest.id,
          },
        })

        if (!autoAccept) {
          const { sendFacultyVerificationEmail } = await import('@/lib/mail')
          const domain = process.env.NEXTAUTH_URL ?? 'http://localhost:3000'
          await sendFacultyVerificationEmail({
            to: normEmail,
            facultyName: ext.name,
            verifyUrl: `${domain}/faculty-verification?token=${verificationToken}`,
            studentName: user.name ?? 'A user',
            researchType: 'JOURNAL',
            researchId: journal.id,
            tokenExpiry,
          }).catch((err) =>
            console.error('[Journal] Failed to send verification email:', err)
          )
        }
      } catch (err) {
        console.error('[Journal] Failed to process external faculty author:', err)
      }
    }

    if ((externalStudentAuthors as ExternalAuthorInput[]).length > 0) {
      console.info(
        `[Journal] ${(externalStudentAuthors as ExternalAuthorInput[]).length} external student author(s) listed for journal ${journal.id} — not persisted (no userId).`
      )
    }

    return NextResponse.json({ journal }, { status: 201 })
  } catch (error) {
    console.error('Error creating journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// ─── DELETE — bulk delete ─────────────────────────────────────────────────────

export async function DELETE(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    if (!['ADMIN', 'SUPERADMIN'].includes(user.role)) {
      return NextResponse.json({ error: 'Only admins can bulk delete journals' }, { status: 403 })
    }

    const body = await req.json()
    const { ids } = body
    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json({ error: 'Journal IDs are required' }, { status: 400 })
    }

    const result = await prisma.journalPaper.deleteMany({ where: { id: { in: ids } } })

    return NextResponse.json({
      message: `Successfully deleted ${result.count} journal(s)`,
      count: result.count,
    })
  } catch (error) {
    console.error('Error bulk deleting journals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
