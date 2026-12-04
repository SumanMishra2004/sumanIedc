import { changeGrantArchive } from '@/lib/research/grant-archive'
import { grantScope, billScope } from '@/lib/research/grant-access'
import { visibleGrantOutputs } from '@/lib/research/grant-outputs'
/**
 * GET    /api/research/grant-in/[id]
 * PATCH  /api/research/grant-in/[id]  — hardened: field allowlists, workflow validation, financial integrity
 * DELETE /api/research/grant-in/[id]
 *
 * Security fixes applied vs original:
 *  - ADMIN logic bug fixed (was requiring isPublic=true before edit — removed)
 *  - Grant status transitions validated via workflow engine (no arbitrary status jumps)
 *  - Field allowlists per role (no mass assignment of amountGranted/usedAmount by FACULTY)
 *  - Financial integrity: usedAmount <= amountGranted enforced in DB transaction
 *  - Audit log on every status change
 *  - 401/403/404 semantics correct
 */

import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { GrantInRole, GrantInStatus, UserRole } from '@prisma/client'
import { GrantInPATCHRequestBodyData } from '@/types/grant-in'
import { grantFileUrl } from "@/lib/research/grant-file-storage"
import {
  canApproveGrant,
  canCompleteGrant,
  isAdminOrHigher,
  isFacultyOrHigher,
  canViewAllResearch,
} from '@/lib/auth/permissions'
import { validateGrantStatusTransition } from '@/lib/auth/workflow'
import { pickAllowedFields, GRANT_FACULTY_FIELDS, GRANT_ADMIN_FIELDS } from '@/lib/auth/field-allowlists'
import { AuditActions, auditGrantFinancial, fromSession } from '@/lib/audit'
import {
  notifyGrantApproved,
  notifyGrantRejected,
  notifyGrantCompleted,
} from '@/lib/notifications'
import { getClientIp } from '@/lib/auth/guard'

// ─── GET ──────────────────────────────────────────────────────────────────────

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const session = await auth()
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })

    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Unauthorized. Please login.' }, { status: 401 })
    }

    const userId   = session.user.id
    const userRole = session.user.role

    const whereClause = { ...grantScope(userId, userRole, true), id }
    if (userRole === UserRole.EDITOR) {
      const grant = await prisma.grantIn.findFirst({ where: whereClause, select: { id: true, projectCode: true, grantInStatus: true,
        publicationMappings: { where: visibleGrantOutputs(userId, userRole), select: { id: true, publicationType: true, journalId: true, bookChapterId: true, patentId: true, copyrightId: true, conferenceId: true } } } })
      return grant ? NextResponse.json({ grant }) : NextResponse.json({ message: 'Grant not found' }, { status: 404 })
    }
    const grant = await prisma.grantIn.findFirst({
      where: whereClause,
      include: {
        facultyAuthors: { include: { user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } } } },
        studentAuthors: { include: { user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } } } },
        bills:          { where: billScope(userId, userRole), include: { user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } } }, orderBy: { createdAt: 'desc' } },
        publicationMappings: {
          where: visibleGrantOutputs(userId, userRole),
          include: {
            journal: { select: { id: true, title: true, journalStatus: true } }, conference: { select: { id: true, conferenceName: true, paperName: true, conferenceStatus: true } },
            patent: { select: { id: true, title: true, patentStatus: true } }, bookChapter: { select: { id: true, title: true, bookChapterStatus: true } }, copyright: { select: { id: true, title: true, copyrightStatus: true } },
          },
        },
      },
    })

    if (!grant) {
      return NextResponse.json({ message: 'Grant not found or you do not have permission to access it.' }, { status: 404 })
    }

    return NextResponse.json({ grant: { ...grant, bills: grant.bills.filter(b => userRole !== UserRole.STUDENT || !b.isMasterPdf).map(b => ({ ...b, fileUrl: grantFileUrl(grant.id, b.fileId) })) } }, { status: 200 })
  } catch (error) {
    console.error('[Grant GET]', error)
    return NextResponse.json({ message: 'Internal server error' }, { status: 500 })
  }
}

// ─── PATCH ────────────────────────────────────────────────────────────────────

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id } = await params
    const session = await auth()
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })

    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Unauthorized' }, { status: 401 })
    }

    const userId   = session.user.id
    const userRole = session.user.role
    const ip       = await getClientIp(req)

    if (userRole === UserRole.STUDENT || userRole === UserRole.EDITOR) {
      return NextResponse.json({ message: 'Forbidden. Students cannot update grants.' }, { status: 403 })
    }

    const body = await req.json() as GrantInPATCHRequestBodyData
    if ('usedAmount' in body || ('hideFromAdmin' in body && userRole !== UserRole.SUPERADMIN)) return NextResponse.json({ message: 'Protected grant field' }, { status: 403 })

    // ── 1. Fetch existing grant ─────────────────────────────────────────────
    const existingGrant = await prisma.grantIn.findUnique({
      where: { ...grantScope(userId, userRole), id },
      include: { facultyAuthors: true, studentAuthors: true },
    })

    if (!existingGrant || (userRole === UserRole.ADMIN && existingGrant.hideFromAdmin)) {
      return NextResponse.json({ message: 'Grant not found.' }, { status: 404 })
    }

    // ── 2. Faculty PI/CoPI check ────────────────────────────────────────────
    if (userRole === UserRole.FACULTY) {
      const facultyEntry = existingGrant.facultyAuthors.find((fa) => fa.userId === userId && fa.verificationStatus === "ACCEPTED")
      if (
        !facultyEntry ||
        facultyEntry.role !== GrantInRole.FACULTY_PI
      ) {
        return NextResponse.json({ message: 'Only PI or CoPI can update this Grant.' }, { status: 403 })
      }
    }

    // ── 3. Grant status transition validation ───────────────────────────────
    if (body.grantInStatus && body.grantInStatus !== existingGrant.grantInStatus) {
      // Only ADMIN/SUPERADMIN can change grant status
      if (!canApproveGrant(userRole)) {
        return NextResponse.json({ message: 'Forbidden — only ADMIN or higher can change grant status.' }, { status: 403 })
      }

      const transition = validateGrantStatusTransition(
        userRole,
        existingGrant.grantInStatus,
        body.grantInStatus as GrantInStatus,
      )
      if (!transition.allowed) {
        return NextResponse.json(
          { message: (transition as { allowed: false; reason: string }).reason },
          { status: (transition as { allowed: false; status: number }).status },
        )
      }
    }

    // ── 4. Field allowlist by role ──────────────────────────────────────────
    const allowlist = isAdminOrHigher(userRole) ? GRANT_ADMIN_FIELDS : GRANT_FACULTY_FIELDS
    const safeBody  = pickAllowedFields(body as unknown as Record<string, unknown>, allowlist) as Record<string, unknown>

    // ── 5. Financial integrity validation ───────────────────────────────────
    // Resolve final values considering both the update and existing state
    const resolvedAmount = (safeBody.amountGranted as number | undefined) ?? existingGrant.amountGranted
    const resolvedUsed   = (safeBody.usedAmount   as number | undefined) ?? existingGrant.usedAmount

    if (resolvedAmount !== null && resolvedAmount !== undefined && resolvedAmount < 0) {
      return NextResponse.json({ message: 'amountGranted cannot be negative.' }, { status: 400 })
    }
    if (resolvedUsed !== null && resolvedUsed !== undefined && resolvedUsed < 0) {
      return NextResponse.json({ message: 'usedAmount cannot be negative.' }, { status: 400 })
    }
    if (
      resolvedAmount !== null && resolvedAmount !== undefined &&
      resolvedUsed   !== null && resolvedUsed   !== undefined &&
      resolvedUsed > resolvedAmount
    ) {
      return NextResponse.json({ message: 'usedAmount cannot exceed amountGranted.' }, { status: 400 })
    }

    // ── 6. When status → GRANTED, initialize financial fields ──────────────
    if (safeBody.grantInStatus === GrantInStatus.GRANTED && existingGrant.grantInStatus !== GrantInStatus.GRANTED) {
      if (!safeBody.amountGranted && !existingGrant.amountGranted) {
        return NextResponse.json({ message: 'amountGranted is required when approving a grant.' }, { status: 400 })
      }
      if (!safeBody.grantDate && !existingGrant.grantDate) {
        return NextResponse.json({ message: 'grantDate is required when approving a grant.' }, { status: 400 })
      }
      // Initialize usedAmount to 0 if not yet set
      if (existingGrant.usedAmount === null) {
        safeBody.usedAmount = 0
      }
    }

    // ── 7. Author list validation (PI/CoPI or ADMIN only) ───────────────────
    if (body.facultyAuthors) {
      if (!isAdminOrHigher(userRole) && userRole !== UserRole.FACULTY) {
        return NextResponse.json({ message: 'Forbidden — cannot modify grant authors.' }, { status: 403 })
      }

      const principals = body.facultyAuthors.filter(f => f.role === GrantInRole.FACULTY_PI)
      if (principals.length !== 1) return NextResponse.json({ message: 'Exactly one active PI is required' }, { status: 400 })
      const previousPi = existingGrant.facultyAuthors.find(f => f.role === GrantInRole.FACULTY_PI && f.verificationStatus === "ACCEPTED")
      if (principals[0].userId !== previousPi?.userId) {
        if (!isAdminOrHigher(userRole)) return NextResponse.json({ message: 'Administrator approval required for PI reassignment' }, { status: 403 })
        const reason = (body as { reason?: string }).reason
        if (!reason?.trim()) return NextResponse.json({ message: 'PI reassignment reason required' }, { status: 400 })
        if (existingGrant.facultyAuthors.some(f => f.userId === principals[0].userId && f.verificationStatus !== "ACCEPTED")) return NextResponse.json({ message: 'PI membership must be verified' }, { status: 409 })
      }
      if (userRole === UserRole.FACULTY) {
        const selfEntry = (body.facultyAuthors as Array<{ userId?: string; role: GrantInRole }>).find(
          (f) => f.userId === userId,
        )
        if (selfEntry?.role !== GrantInRole.FACULTY_PI) {
          return NextResponse.json({ message: 'PI/CoPI cannot remove themselves from the grant.' }, { status: 400 })
        }
      }
    }

    // ── 8. Build update in a transaction for financial operations ───────────
    const updatePayload: any = { ...safeBody }

    if (safeBody.applicationDate) updatePayload.applicationDate = new Date(safeBody.applicationDate as string)
    if (safeBody.grantDate)       updatePayload.grantDate       = new Date(safeBody.grantDate as string)

    if (body.facultyAuthors) {
      const team = body.facultyAuthors as Array<{ userId: string; role: GrantInRole }>
      const ids = team.map(member => member.userId)
      if (ids.some(id => !/^[a-f\d]{24}$/i.test(id)) || team.some(member => !Object.values(GrantInRole).includes(member.role)) ||
          await prisma.user.count({ where: { id: { in: ids }, role: { not: UserRole.STUDENT } } }) !== ids.length) {
        return NextResponse.json({ message: 'Invalid or duplicate faculty member' }, { status: 400 })
      }
      updatePayload.facultyAuthors = {
        deleteMany: { AND: [{ userId: { not: null } }, { userId: { notIn: ids } }] },
        update: team.flatMap(f => existingGrant.facultyAuthors.filter(a => a.userId === f.userId && a.role !== f.role).map(a => ({ where: { id: a.id }, data: { role: f.role } }))),
        create: team.filter(f => !existingGrant.facultyAuthors.some(a => a.userId === f.userId)).map(f => ({ userId: f.userId, role: f.role })),
      }
    }
    if (body.studentAuthors) {
      const ids = (body.studentAuthors as Array<{ userId: string }>).map(s => s.userId)
      if (ids.some(id => !/^[a-f\d]{24}$/i.test(id)) || await prisma.user.count({ where: { id: { in: ids }, role: UserRole.STUDENT } }) !== ids.length) {
        return NextResponse.json({ message: 'Invalid or duplicate student member' }, { status: 400 })
      }
      updatePayload.studentAuthors = { deleteMany: { userId: { notIn: ids } }, create: ids.filter(id => !existingGrant.studentAuthors.some(a => a.userId === id)).map(userId => ({ userId })) }
    }
    const updatedGrant = await prisma.$transaction(async tx => {
      const changed = await tx.grantIn.update({
      where: { id },
      data:  updatePayload,
      include: { facultyAuthors: true, studentAuthors: true },
    })
      await tx.auditLog.create({ data: { resourceType: "GrantIn", resourceId: id, actorId: userId, actorRole: userRole,
        action: body.facultyAuthors || body.studentAuthors ? "GRANT_TEAM_UPDATED" : "GRANT_UPDATED", reason: (body as { reason?: string }).reason,
        oldValue: { members: existingGrant.facultyAuthors.map(a => ({ userId: a.userId, role: a.role })), amountGranted: existingGrant.amountGranted },
        newValue: { members: changed.facultyAuthors.map(a => ({ userId: a.userId, role: a.role })), amountGranted: changed.amountGranted } } })
      return changed
    })

    // ── 9. Audit log for status changes ─────────────────────────────────────
    if (existingGrant.grantInStatus !== updatedGrant.grantInStatus) {
      const actionMap: Record<string, (typeof AuditActions)[keyof typeof AuditActions]> = {
        GRANTED:   AuditActions.GRANT_APPROVED,
        REJECTED:  AuditActions.GRANT_REJECTED,
        COMPLETED: AuditActions.GRANT_COMPLETED,
      }
      const action = actionMap[updatedGrant.grantInStatus] ?? AuditActions.GRANT_CREATED

      await auditGrantFinancial({
        session:      session as { user: { id: string; email: string; role: string } },
        action,
        resourceType: 'GrantIn',
        resourceId:   id,
        oldValue:     { status: existingGrant.grantInStatus, amountGranted: existingGrant.amountGranted },
        newValue:     { status: updatedGrant.grantInStatus, amountGranted: updatedGrant.amountGranted },
        ipAddress:    ip,
      })

      // ── 10. Status-change notifications ──────────────────────────────────
      const allAuthorIds = [
        ...updatedGrant.facultyAuthors.map((fa) => fa.userId).filter((uid): uid is string => uid !== null),
        ...updatedGrant.studentAuthors.map((sa) => sa.userId),
      ]
      const projectCode = updatedGrant.projectCode ?? 'N/A'

      if (updatedGrant.grantInStatus === GrantInStatus.GRANTED) {
        await notifyGrantApproved({ grantId: id, projectCode, authorIds: allAuthorIds })
      } else if (updatedGrant.grantInStatus === GrantInStatus.REJECTED) {
        await notifyGrantRejected({ grantId: id, projectCode, authorIds: allAuthorIds })
      } else if (updatedGrant.grantInStatus === GrantInStatus.COMPLETED) {
        await notifyGrantCompleted({ grantId: id, projectCode, authorIds: allAuthorIds })
      }
    }

    return NextResponse.json({ message: 'Grant Updated Successfully ✅', grant: updatedGrant }, { status: 200 })
  } catch (error) {
    console.error('[Grant PATCH]', error)
    return NextResponse.json({ message: 'Internal Server Error' }, { status: 500 })
  }
}

// ─── DELETE ───────────────────────────────────────────────────────────────────

export async function DELETE(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return changeGrantArchive(req, [(await context.params).id])
}
export async function POST(req: NextRequest, context: { params: Promise<{ id: string }> }) {
  return changeGrantArchive(req, [(await context.params).id], true)
}
