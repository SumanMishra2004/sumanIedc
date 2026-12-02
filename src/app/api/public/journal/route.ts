import prisma from "@/lib/prisma"
import { NextRequest, NextResponse } from "next/server"

const authorInclude = {
  studentAuthors: {
    include: { user: { select: { id: true, name: true, email: true, image: true } } },
  },
  facultyAuthors: {
    include: { user: { select: { id: true, name: true, email: true, image: true } } },
  },
  journalDetails: true,
} as const

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams

    const page  = Math.max(1, parseInt(sp.get('page')  ?? '1'))
    const limit = Math.min(100, Math.max(1, parseInt(sp.get('limit') ?? '10')))
    const skip  = (page - 1) * limit
    const sortBy    = sp.get('sortBy')    ?? 'createdAt'
    const sortOrder = (sp.get('sortOrder') ?? 'desc') as 'asc' | 'desc'

    // HARD LOCK: public API always enforces isPublic=true + PUBLISHED status
    const where: Record<string, unknown> = {
      isPublic:      true,
      journalStatus: 'PUBLISHED',
    }

    // Paper-level filters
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

    // JournalDetails-level filters (via nested where)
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

    // Full-text search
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
                { issn:        { contains: search, mode: 'insensitive' } },
              ],
            },
          },
        },
      ]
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
    console.error('Error fetching public journals:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
