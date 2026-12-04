/**
 * GET    /api/admin/events/[id]  — EDITOR+
 * PATCH  /api/admin/events/[id]  — EDITOR+: edit fields + status transitions via workflow engine
 * DELETE /api/admin/events/[id]  — ADMIN+ only (hard delete; use ARCHIVE in normal flow)
 *
 * Status lifecycle (enforced server-side):
 *   DRAFT → PUBLISHED
 *   PUBLISHED → CANCELLED | ARCHIVED | DRAFT (ADMIN only)
 *   CANCELLED → ARCHIVED
 *   ARCHIVED → PUBLISHED (SUPERADMIN only)
 */

import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { requireEditor, requireAdmin, getClientIp } from '@/lib/auth/guard'
import { canManageEvents } from '@/lib/auth/permissions'
import { validateEventStatusTransition } from '@/lib/auth/workflow'
import {
  pickAllowedFields,
  EVENT_EDITOR_FIELDS,
  EVENT_EDITOR_STATUS_FIELDS,
} from '@/lib/auth/field-allowlists'
import { AuditActions, writeAuditLog, fromSession } from '@/lib/audit'
import { EventStatus } from '@prisma/client'

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await requireEditor(req)
    if (!guard.ok) return guard.response
    const { id } = await params
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({error:"Invalid event ID"},{status:400})

    const event = await prisma.event.findUnique({ where: { id } })
    if (!event) return NextResponse.json({ error: 'Event not found' }, { status: 404 })

    return NextResponse.json({ event })
  } catch (error) {
    console.error('[Event GET]', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const guard = await requireEditor(req)
    if (!guard.ok) return guard.response
    const { session } = guard
    const { id } = await params
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({error:"Invalid event ID"},{status:400})
    const body = await req.json()
    const { role } = session.user
    const ip = await getClientIp(req)

    const existing = await prisma.event.findUnique({ where: { id } })
    if (!existing) return NextResponse.json({ error: 'Event not found' }, { status: 404 })

    // Apply per-role field allowlist
    const allowlist = canManageEvents(role) ? EVENT_EDITOR_STATUS_FIELDS : EVENT_EDITOR_FIELDS
    const safeBody  = pickAllowedFields(body, allowlist) as Record<string, unknown>

    // Validate status transition if requested
    const newStatus = safeBody.eventStatus as EventStatus | undefined
    if (newStatus && newStatus !== existing.eventStatus) {
      const transition = validateEventStatusTransition(role, existing.eventStatus, newStatus)
      if (!transition.allowed) {
        return NextResponse.json(
          { error: (transition as { allowed: false; reason: string }).reason },
          { status: (transition as { allowed: false; status: number }).status },
        )
      }
    }

    if (safeBody.registrationLink !== undefined && !/^https?:\/\//i.test(String(safeBody.registrationLink))) return NextResponse.json({error:"Use an HTTP or HTTPS registration URL"},{status:400})
    // Validate eventDate if provided
    if (safeBody.eventDate !== undefined) {
      const parsedDate = new Date(safeBody.eventDate as string)
      if (isNaN(parsedDate.getTime())) {
        return NextResponse.json({ error: 'Invalid eventDate' }, { status: 400 })
      }
      safeBody.eventDate = parsedDate
    }

    // Validate registrationCost
    if (safeBody.registrationCost !== undefined && safeBody.registrationCost !== null) {
      const cost = Number(safeBody.registrationCost)
      if (!Number.isFinite(cost) || cost < 0) {
        return NextResponse.json({ error: 'registrationCost must be a non-negative number' }, { status: 400 })
      }
      safeBody.registrationCost = cost
    }

    if (newStatus === existing.eventStatus) return NextResponse.json({error:"Event already has this status"},{status:409})
    if (newStatus === "ARCHIVED" && existing.eventStatus === "PUBLISHED" && existing.eventDate > new Date())
      return NextResponse.json({error:"Cancel an upcoming event before archiving it"},{status:409})
    const reason = typeof body.reason === "string" ? body.reason.trim() : ""
    if ((newStatus === "CANCELLED" || newStatus === "DRAFT" || existing.eventStatus === "ARCHIVED" || existing.eventStatus==="CANCELLED" && newStatus==="PUBLISHED") && !reason)
      return NextResponse.json({error:"Provide a reason"},{status:400})
    if (body.expectedUpdatedAt && body.expectedUpdatedAt !== existing.updatedAt.toISOString())
      return NextResponse.json({error:"Reload the updated event"},{status:409})
    const updated = await prisma.$transaction(async tx => {
      const change = await tx.event.updateMany({where:{id,updatedAt:existing.updatedAt},data:safeBody})
      if (!change.count) return null
      const event = await tx.event.findUniqueOrThrow({where:{id}})
      await tx.auditLog.create({data:{actorId:session.user.id,actorRole:role,actorEmail:session.user.email,
        resourceType:"Event",resourceId:id,action:newStatus ? "EVENT_"+newStatus : "EVENT_UPDATED",reason,ipAddress:ip,
        oldValue:{name:existing.name,eventStatus:existing.eventStatus},newValue:{name:event.name,eventStatus:event.eventStatus}}})
      return event
    })
    if (!updated) return NextResponse.json({error:"Event changed; reload and retry"},{status:409})
    return NextResponse.json({ event: updated })
  } catch (error) {
    console.error('[Event PATCH]', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    // Hard delete requires ADMIN+ (preferred flow is ARCHIVE via PATCH)
    const guard = await requireAdmin(req)
    if (!guard.ok) return guard.response
    const { id } = await params
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({error:"Invalid event ID"},{status:400})

    const existing = await prisma.event.findUnique({ where: { id } })
    if (!existing) return NextResponse.json({ error: 'Event not found' }, { status: 404 })

    await prisma.$transaction(async tx=>{await tx.event.delete({where:{id}}); await tx.auditLog.create({data:{actorId:guard.session.user.id,actorRole:guard.session.user.role,actorEmail:guard.session.user.email,action:"EVENT_DELETED",resourceType:"Event",resourceId:id,oldValue:{eventStatus:existing.eventStatus}}})})
    return NextResponse.json({ message: 'Event deleted successfully' })
  } catch (error) {
    console.error('[Event DELETE]', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
