import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'

export async function GET() {
  const user = (await auth())?.user
  if (user?.role !== 'SUPERADMIN') return new Response(null, { status: user ? 403 : 401 })
  const grants = await prisma.grantIn.findMany({ where: { deletedAt: { not: null } }, orderBy: { deletedAt: 'desc' },
    select: { id: true, projectCode: true, deletedAt: true, deletionReason: true } })
  return Response.json({ grants })
}
