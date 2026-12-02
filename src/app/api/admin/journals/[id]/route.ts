import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import {
  TeacherStatus,
  JournalStatus,
  JournalScope,
  JournalReviewType,
  JournalAccessType,
  JournalIndexing,
  JournalQuartile,
  JournalPublicationMode,
} from '@prisma/client'
import { isAdminOrHigher, isEditorOrHigher } from '@/lib/auth/permissions'

async function requireAdmin() {
  const session = await auth()
  if (!session?.user || !isAdminOrHigher(session.user.role)) return null
  return session
}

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

// GET /api/admin/journals/[id]
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireEditorOrHigher()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized — EDITOR access required' }, { status: 403 })
    }

    const { id } = await params
    const journal = await prisma.journalPaper.findUnique({ where: { id }, include: authorInclude })

    if (!journal) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    return NextResponse.json({ journal })
  } catch (error) {
    console.error('Error fetching admin journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// PATCH /api/admin/journals/[id]
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAdmin()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized — ADMIN access required' }, { status: 403 })
    }

    const { id } = await params
    const body = await req.json()

    const existing = await prisma.journalPaper.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    // ── Paper-level fields ────────────────────────────────────────────────────
    const paperEnumValidators: Record<string, string[]> = {
      teacherStatus: Object.values(TeacherStatus),
      journalStatus: Object.values(JournalStatus),
    }
    for (const [field, values] of Object.entries(paperEnumValidators)) {
      if (body[field] !== undefined && !values.includes(body[field])) {
        return NextResponse.json({ error: `Invalid ${field} value: ${body[field]}` }, { status: 400 })
      }
    }

    const paperUpdate: Record<string, unknown> = {}
    const paperFields = [
      'teacherStatus', 'journalStatus', 'isPublic', 'doi', 'paperLink',
      'title', 'abstract', 'keywords', 'coverImage', 'documentUrl',
      'registrationFees', 'reimbursement', 'updateComment', 'volume', 'issue',
    ]
    for (const f of paperFields) {
      if (body[f] !== undefined) {
        if (f === 'isPublic') paperUpdate[f] = Boolean(body[f])
        else if (f === 'registrationFees' || f === 'reimbursement')
          paperUpdate[f] = body[f] !== null ? parseFloat(body[f]) : null
        else paperUpdate[f] = body[f]
      }
    }
    if (body.publicationDate !== undefined)
      paperUpdate.publicationDate = body.publicationDate ? new Date(body.publicationDate) : null

    // ── JournalDetails-level fields ───────────────────────────────────────────
    const detailsEnumValidators: Record<string, string[]> = {
      scope: Object.values(JournalScope),
      reviewType: Object.values(JournalReviewType),
      accessType: Object.values(JournalAccessType),
      indexing: Object.values(JournalIndexing),
      quartile: Object.values(JournalQuartile),
      publicationMode: Object.values(JournalPublicationMode),
    }
    for (const [field, values] of Object.entries(detailsEnumValidators)) {
      if (body[field] !== undefined && !values.includes(body[field])) {
        return NextResponse.json({ error: `Invalid ${field} value: ${body[field]}` }, { status: 400 })
      }
    }

    const detailsUpdate: Record<string, unknown> = {}
    const detailsFields = ['journalName', 'publisher', 'issn', 'scope', 'reviewType', 'accessType', 'indexing', 'quartile', 'publicationMode']
    for (const f of detailsFields) {
      if (body[f] !== undefined) detailsUpdate[f] = body[f]
    }
    if (body.impactFactor !== undefined)
      detailsUpdate.impactFactor = body.impactFactor !== null ? parseFloat(body.impactFactor) : null
    if (body.impactFactorDate !== undefined)
      detailsUpdate.impactFactorDate = body.impactFactorDate ? new Date(body.impactFactorDate) : null

    if (Object.keys(paperUpdate).length === 0 && Object.keys(detailsUpdate).length === 0) {
      return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 })
    }

    // Apply updates
    if (Object.keys(detailsUpdate).length > 0) {
      await prisma.journalDetails.update({
        where: { id: existing.journalDetailsId },
        data: detailsUpdate,
      })
    }

    const journal = await prisma.journalPaper.update({
      where: { id },
      data: paperUpdate,
      include: authorInclude,
    })

    return NextResponse.json({ journal })
  } catch (error) {
    console.error('Error updating admin journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

// DELETE /api/admin/journals/[id]
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireAdmin()
    if (!session) {
      return NextResponse.json({ error: 'Unauthorized — ADMIN access required' }, { status: 403 })
    }

    const { id } = await params
    const existing = await prisma.journalPaper.findUnique({ where: { id } })
    if (!existing) {
      return NextResponse.json({ error: 'Journal not found' }, { status: 404 })
    }

    if (existing.teacherStatus === 'PUBLISHED' && session.user.role !== 'SUPERADMIN') {
      return NextResponse.json(
        { error: 'Only SUPERADMIN can delete published journals' },
        { status: 403 }
      )
    }

    await prisma.journalPaper.delete({ where: { id } })

    return NextResponse.json({ message: 'Journal deleted successfully' })
  } catch (error) {
    console.error('Error deleting admin journal:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
