import { grantScope } from '@/lib/research/grant-access'
import { visibleGrantOutputs } from '@/lib/research/grant-outputs'
/**
 * DELETE /api/research/grant-in/[id]/mapping/[mappingId]
 *
 * Remove a publication mapping from a grant.
 *
 * Only PI/CoPI or ADMIN+ can delete mappings.
 * 404 returned when the mapping doesn't belong to this grant (avoids leaking existence).
 */

import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { GrantInRole } from '@prisma/client'
import { isAdminOrHigher } from '@/lib/auth/permissions'
import { AuditActions, writeAuditLog, fromSession } from '@/lib/audit'
import { getClientIp } from '@/lib/auth/guard'

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; mappingId: string }> },
) {
  try {
    const session = await auth()
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id: grantId, mappingId } = await params
    const userId   = session.user.id
    const userRole = session.user.role
    const ip       = await getClientIp(req)

    // Verify mapping belongs to this grant
    const mapping = await prisma.grantInMapping.findFirst({
      where: { id: mappingId, grantInId: grantId, AND: [visibleGrantOutputs(userId, userRole), { grantIn: { is: grantScope(userId, userRole) } }] },
    })

    if (!mapping) {
      return NextResponse.json({ error: 'Mapping not found' }, { status: 404 })
    }

    // Only PI/CoPI or ADMIN+ can remove mappings
    const isAdmin = isAdminOrHigher(userRole)
    if (!isAdmin) {
      const piEntry = await prisma.grantInTeacherAuthor.findFirst({
        where: {
          grantInId: grantId,
          userId,
          role: GrantInRole.FACULTY_PI, verificationStatus: 'ACCEPTED',
        },
      })
      if (!piEntry) {
        return NextResponse.json(
          { error: 'Only the grant PI, Co-PI, or an administrator can remove publication mappings' },
          { status: 403 },
        )
      }
    }

    await prisma.grantInMapping.delete({ where: { id: mappingId } })

    writeAuditLog({
      ...fromSession(session as { user: { id: string; email: string; role: string } }),
      action:       AuditActions.GRANT_MAPPING_DELETED,
      resourceType: 'GrantInMapping',
      resourceId:   mappingId,
      oldValue:     {
        grantId,
        publicationType: mapping.publicationType,
        journalId:       mapping.journalId,
        conferenceId:    mapping.conferenceId,
        bookChapterId:   mapping.bookChapterId,
        patentId:        mapping.patentId,
        copyrightId:     mapping.copyrightId,
      },
      ipAddress: ip,
    }).catch(() => {})

    return NextResponse.json({ message: 'Mapping removed successfully' })
  } catch (error) {
    console.error('[GrantMapping DELETE]', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; mappingId: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  if (user.role !== 'EDITOR' && user.role !== 'SUPERADMIN') return new Response(null, { status: 403 })
  const { id, mappingId } = await ctx.params
  const body = await req.json()
  if (!['VERIFIED','CORRECTION_REQUESTED'].includes(body.decision) || typeof body.comment !== 'string' || !body.comment.trim()) {
    return Response.json({ error: 'Review decision and comment required' }, { status: 400 })
  }
  const mapping = await prisma.grantInMapping.findFirst({ where: { id: mappingId, grantInId: id,
    AND: [visibleGrantOutputs(user.id,user.role), { grantIn: { is: grantScope(user.id,user.role,true) } }] } })
  if (!mapping) return new Response(null, { status: 404 })
  await prisma.auditLog.create({ data: { resourceId: id, resourceType: 'GrantIn', action: 'GRANT_MAPPING_REVIEW',
    actorId: user.id, actorRole: user.role, reason: body.comment.trim(), newValue: { mappingId, decision: body.decision } } })
  return new Response(null, { status: 204 })
}
