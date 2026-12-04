import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { activeGrant } from './grant-access'

export async function changeGrantArchive(req: Request, ids: string[], restore = false) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  if (user.role !== 'SUPERADMIN') return new Response(null, { status: 403 })
  const reason = (await req.json().catch(() => null))?.reason
  if (!ids.length || ids.some(id => !/^[a-f\d]{24}$/i.test(id)) || typeof reason !== 'string' || !reason.trim()) {
    return Response.json({ message: 'Grant IDs and a reason are required' }, { status: 400 })
  }
  const changed = await prisma.$transaction(async tx => {
    const where = { id: { in: ids }, ...(restore ? { deletedAt: { not: null } } : activeGrant) }
    if (await tx.grantIn.count({ where }) !== ids.length) return false
    await tx.grantIn.updateMany({ where, data: restore ? { deletedAt: null, deletedById: null, deletionReason: null } :
      { deletedAt: new Date(), deletedById: user.id, deletionReason: reason.trim() } })
    await tx.auditLog.createMany({ data: ids.map(resourceId => ({ resourceId, resourceType: 'GrantIn', actorId: user.id,
      actorRole: user.role, action: restore ? 'GRANT_RESTORED' : 'GRANT_ARCHIVED', reason: reason.trim() })) })
    return true
  })
  return changed ? Response.json({ count: ids.length, message: restore ? 'Grant restored' : 'Grant archived' }) : new Response(null, { status: 404 })
}
