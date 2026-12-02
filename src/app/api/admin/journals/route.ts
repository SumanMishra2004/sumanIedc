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
import { isAdminOrHigher, isEditorOrHigher } from '@/lib/auth/permissions'

async function requireEditorOrHigher() {
  const session = await auth()
  if (!session?.user || !isEditorOrHigher(session.user.role)) return null
  return session
}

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

export async function GET(req: NextRequest) {
  try {
    const session = await requireEditorOrHigher()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized — EDITOR access required' }, { status: 403 })
    }

    const sp = req.nextUrl.searchParams
    const page = Math.max(1, parseInt(sp.get('page') ?? '1'))
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') ?? '10')))
    const skip = (page - 1) * limit
    const sortBy = sp.get('sortBy') ?? 'createdAt'
    const sortOrder = (sp.get('sortOrder') ?? 'desc') as 'asc' | 'desc'

    const where: Record<string, unknown> = {}

    const teacherStatus = sp.get('teacherStatus')
    if (teacherStatus) {
      if (!Object.values(TeacherStatus).includes(teacherStatus as TeacherStatus)) {
        return NextResponse.json({ error: 'Invalid teacherStatus value' }, { status: 400 })
      }
      where.teacherStatus = teacherStatus
    }

    const journalStatus = sp.get('journalStatus')
    if (journalStatus) {
      if (!Object.values(JournalStatus).includes(journalStatus as JournalStatus)) {
        return NextResponse.json({ error: 'Invalid journalStatus value' }, { status: 400 })
      }
      where.journalStatus = journalStatus
    }

    const department = sp.get('department')
    if (department) {
      where.OR = [
        { studentAuthors: { some: { user: { department: { equals: department, mode: 'insensitive' } } } } },
        { facultyAuthors: { some: { user: { department: { equals: department, mode: 'insensitive' } } } } },
      ]
    }

    // Filters on JournalDetails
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

    const search = sp.get('search')
    if (search) {
      const searchConditions = [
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
        where.AND = [{ OR: where.OR }, { OR: searchConditions }]
        delete where.OR
      } else {
        where.OR = searchConditions
      }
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
    console.error('Error fetching admin journals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
