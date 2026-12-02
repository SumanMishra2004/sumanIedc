import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { TeacherStatus, UserRole } from '@prisma/client'

export async function GET(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized - Please login' }, { status: 401 })
    }

    const sp = req.nextUrl.searchParams

    const where: Record<string, unknown> = {}

    // Role-based access control
    if (session.user.role === UserRole.STUDENT) {
      where.studentAuthors = { some: { userId: session.user.id } }
    } else if (session.user.role === UserRole.FACULTY) {
      where.facultyAuthors = { some: { userId: session.user.id } }
    }

    const teacherStatus = sp.get('teacherStatus')
    if (teacherStatus) where.teacherStatus = teacherStatus as TeacherStatus

    const isPublicParam = sp.get('isPublic')
    if (isPublicParam !== null && isPublicParam !== undefined) {
      where.isPublic = isPublicParam === 'true'
    }

    const keyword = sp.get('keyword')
    if (keyword) where.keywords = { has: keyword }

    const createdFrom = sp.get('createdFrom')
    const createdTo   = sp.get('createdTo')
    if (createdFrom || createdTo) {
      where.createdAt = {
        ...(createdFrom ? { gte: new Date(createdFrom) } : {}),
        ...(createdTo   ? { lte: new Date(createdTo)   } : {}),
      }
    }

    const publishedFrom = sp.get('publishedFrom')
    const publishedTo   = sp.get('publishedTo')
    if (publishedFrom || publishedTo) {
      where.publicationDate = {
        ...(publishedFrom ? { gte: new Date(publishedFrom) } : {}),
        ...(publishedTo   ? { lte: new Date(publishedTo)   } : {}),
      }
    }

    const minFees = sp.get('minRegistrationFees')
    const maxFees = sp.get('maxRegistrationFees')
    if (minFees || maxFees) {
      where.registrationFees = {
        ...(minFees ? { gte: parseFloat(minFees) } : {}),
        ...(maxFees ? { lte: parseFloat(maxFees) } : {}),
      }
    }

    const minReimb = sp.get('minReimbursement')
    const maxReimb = sp.get('maxReimbursement')
    if (minReimb || maxReimb) {
      where.reimbursement = {
        ...(minReimb ? { gte: parseFloat(minReimb) } : {}),
        ...(maxReimb ? { lte: parseFloat(maxReimb) } : {}),
      }
    }

    // JournalDetails filters
    const detailsFilter: Record<string, unknown> = {}
    const scope           = sp.get('scope')
    const reviewType      = sp.get('reviewType')
    const accessType      = sp.get('accessType')
    const indexing        = sp.get('indexing')
    const quartile        = sp.get('quartile')
    const publicationMode = sp.get('publicationMode')
    const publisher       = sp.get('publisher')
    const minIF           = sp.get('minImpactFactor')
    const maxIF           = sp.get('maxImpactFactor')

    if (scope)           detailsFilter.scope           = scope
    if (reviewType)      detailsFilter.reviewType      = reviewType
    if (accessType)      detailsFilter.accessType      = accessType
    if (indexing)        detailsFilter.indexing        = indexing
    if (quartile)        detailsFilter.quartile        = quartile
    if (publicationMode) detailsFilter.publicationMode = publicationMode
    if (publisher)       detailsFilter.publisher       = { contains: publisher, mode: 'insensitive' }
    if (minIF || maxIF)  detailsFilter.impactFactor    = {
      ...(minIF ? { gte: parseFloat(minIF) } : {}),
      ...(maxIF ? { lte: parseFloat(maxIF) } : {}),
    }

    if (Object.keys(detailsFilter).length > 0) {
      where.journalDetails = { is: detailsFilter }
    }

    const search = sp.get('search')
    if (search) {
      where.OR = [
        { title:    { contains: search, mode: 'insensitive' } },
        { abstract: { contains: search, mode: 'insensitive' } },
        { doi:      { contains: search, mode: 'insensitive' } },
        {
          journalDetails: {
            is: {
              OR: [
                { journalName: { contains: search, mode: 'insensitive' } },
                { publisher:   { contains: search, mode: 'insensitive' } },
              ],
            },
          },
        },
      ]
    }

    const facultyAuthorIds = sp.get('facultyAuthorIds')
    if (facultyAuthorIds) {
      const ids = facultyAuthorIds.split(',').filter(Boolean)
      if (ids.length > 0) where.facultyAuthors = { some: { userId: { in: ids } } }
    }

    const studentAuthorIds = sp.get('studentAuthorIds')
    if (studentAuthorIds) {
      const ids = studentAuthorIds.split(',').filter(Boolean)
      if (ids.length > 0) where.studentAuthors = { some: { userId: { in: ids } } }
    }

    const journals = await prisma.journalPaper.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      include: {
        journalDetails: true,
        studentAuthors: { include: { user: { select: { name: true, email: true } } } },
        facultyAuthors: { include: { user: { select: { name: true, email: true } } } },
      },
    })

    const headers = [
      'ID', 'Title', 'Journal Name', 'ISSN', 'Abstract',
      'Scope', 'Review Type', 'Access Type', 'Indexing', 'Quartile',
      'Publication Mode', 'Teacher Status', 'Impact Factor', 'Impact Factor Date',
      'Publisher', 'Paper Link', 'DOI', 'Publication Date', 'Volume', 'Issue',
      'Registration Fees', 'Reimbursement', 'Is Public',
      'Keywords', 'Student Authors', 'Faculty Authors',
      'Created At', 'Updated At', 'Cover Image', 'Document URL',
    ]

    const csvRows = [
      headers.join(','),
      ...journals.map((j) => {
        const jd = j.journalDetails
        const studentAuthors = j.studentAuthors
          .map((sa) => `${sa.user.name} (${sa.user.email})`).join('; ')
        const facultyAuthors = j.facultyAuthors
          .map((fa) => `${fa.user?.name ?? 'Unknown'} (${fa.user?.email ?? 'N/A'})`).join('; ')
        const keywords = j.keywords.join('; ')

        return [
          j.id,
          `"${(j.title || '').replace(/"/g, '""')}"`,
          `"${(jd?.journalName || '').replace(/"/g, '""')}"`,
          jd?.issn || '',
          `"${(j.abstract || '').replace(/"/g, '""')}"`,
          jd?.scope || '',
          jd?.reviewType || '',
          jd?.accessType || '',
          jd?.indexing || '',
          jd?.quartile || '',
          jd?.publicationMode || '',
          j.teacherStatus,
          jd?.impactFactor || '',
          jd?.impactFactorDate ? new Date(jd.impactFactorDate).toISOString() : '',
          `"${(jd?.publisher || '').replace(/"/g, '""')}"`,
          j.paperLink || '',
          j.doi || '',
          j.publicationDate ? new Date(j.publicationDate).toISOString() : '',
          j.volume || '',
          j.issue || '',
          j.registrationFees || '',
          j.reimbursement || '',
          j.isPublic,
          `"${keywords}"`,
          `"${studentAuthors}"`,
          `"${facultyAuthors}"`,
          new Date(j.createdAt).toISOString(),
          new Date(j.updatedAt).toISOString(),
          j.coverImage || '',
          j.documentUrl || '',
        ].join(',')
      }),
    ]

    return new NextResponse(csvRows.join('\n'), {
      headers: {
        'Content-Type': 'text/csv',
        'Content-Disposition': `attachment; filename="journals-${new Date().toISOString()}.csv"`,
      },
    })
  } catch (error) {
    console.error('Error exporting journals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
