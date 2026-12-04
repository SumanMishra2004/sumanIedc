import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { grantScope } from '@/lib/research/grant-access'

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  if (user.role !== 'ADMIN' && user.role !== 'SUPERADMIN') return new Response(null, { status: 403 })
  const { id } = await ctx.params
  const page = Number(new URL(req.url).searchParams.get('page') ?? '1')
  if (!Number.isSafeInteger(page) || page < 1 || !/^[a-f\d]{24}$/i.test(id)) return new Response(null, { status: 400 })
  const grant = await prisma.grantIn.findFirst({ where: { ...(user.role === 'ADMIN' ? grantScope(user.id, user.role) : {}), id },
    select: { bills: { select: { id: true } } } })
  if (!grant) return new Response(null, { status: 404 })
  const events = await prisma.auditLog.findMany({ where: { OR: [{ resourceType: 'GrantIn', resourceId: id },
    { resourceType: 'GrantInBill', resourceId: { in: grant.bills.map(b => b.id) } }] }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * 50, take: 50 })
  return Response.json({ events, page })
}
