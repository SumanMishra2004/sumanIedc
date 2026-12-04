import { NextResponse } from 'next/server'
import { z } from 'zod'
import { requireAdmin } from '@/lib/auth/guard'
import { canAssignRole, canManageUser } from '@/lib/auth/permissions'
import prisma from '@/lib/prisma'
import { AuditActions } from '@/lib/audit'

const address = z.string().trim().email().toLowerCase()
const assignment = z.object({
  email: address,
  role: z.string().toUpperCase().pipe(z.enum(['STUDENT', 'FACULTY', 'EDITOR', 'ADMIN', 'SUPERADMIN'])),
})

const failure = (error: string, status: number) => NextResponse.json({ error }, { status })

export async function GET() {
  const guard = await requireAdmin()
  if (!guard.ok) return guard.response
  try {
    const all_user = await prisma.specialUser.findMany({ orderBy: { id: 'asc' } })
    return NextResponse.json({ all_user })
  } catch {
    return failure('Could not load role assignments', 500)
  }
}

async function change(request: Request, method: 'POST' | 'PATCH' | 'DELETE') {
  const guard = await requireAdmin()
  if (!guard.ok) return guard.response
  const actor = guard.session.user
  const input = await request.json().catch(() => null)
  const parsed = (method === 'DELETE' ? assignment.omit({ role: true }) : assignment).safeParse(input)
  if (!parsed.success) return failure('Invalid email or role', 400)
  const { email } = parsed.data
  const role = method === 'DELETE' ? 'STUDENT' : assignment.parse(input).role
  if (actor.email.toLowerCase() === email || !canAssignRole(actor.role, role)) {
    return failure('Role change is not permitted', 403)
  }
  try {
    return await prisma.$transaction(async tx => {
      const existing = await tx.specialUser.findUnique({ where: { email } })
      const account = await tx.user.findUnique({ where: { email }, select: { id: true, role: true } })
      if ((existing && !canManageUser(actor.role, existing.role)) || (account && !canManageUser(actor.role, account.role))) {
        return failure('Insufficient permissions for this account', 403)
      }
      if (method === 'POST' && existing) return failure('Assignment already exists', 409)
      if (method !== 'POST' && !existing) return failure('Assignment not found', 404)
      let specialUser
      if (method === 'DELETE') await tx.specialUser.delete({ where: { email } })
      else if (method === 'POST') specialUser = await tx.specialUser.create({ data: { email, role } })
      else specialUser = await tx.specialUser.update({ where: { email }, data: { role } })
      if (account) await tx.user.update({ where: { id: account.id }, data: { role } })
      await tx.auditLog.create({ data: {
        actorId: actor.id, actorEmail: actor.email, actorRole: actor.role, action: AuditActions.USER_ROLE_CHANGED,
        resourceType: 'SpecialUser', resourceId: email, oldValue: { role: existing?.role ?? null },
        newValue: { role: method === 'DELETE' ? null : role },
      } })
      return NextResponse.json(specialUser ? { specialUser } : { message: 'Assignment removed' }, { status: method === 'POST' ? 201 : 200 })
    })
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && ['P2002', 'P2034'].includes(String(error.code))) {
      return failure('Assignment changed concurrently. Refresh and retry.', 409)
    }
    return failure('Could not save role assignment', 500)
  }
}

export const POST = (request: Request) => change(request, 'POST')
export const PATCH = (request: Request) => change(request, 'PATCH')
export const DELETE = (request: Request) => change(request, 'DELETE')
