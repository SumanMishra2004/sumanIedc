import { grantScope } from '@/lib/research/grant-access'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { regenerateMasterPdf } from '@/lib/research/masterPdf.service'

export async function POST(_: Request, context: { params: Promise<{ id: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  if (user.role === 'STUDENT' || user.role === 'EDITOR') return new Response(null, { status: 403 })
  const { id } = await context.params
  if (!/^[a-f\d]{24}$/i.test(id)) return new Response(null, { status: 404 })
  const scope = user.role === 'SUPERADMIN' ? {} : user.role === 'ADMIN' ? { hideFromAdmin: false } :
    { facultyAuthors: { some: { userId: user.id, role: 'FACULTY_PI' as const, verificationStatus: 'ACCEPTED' as const } } }
  if (!(await prisma.grantIn.findFirst({ where: { id, AND: [grantScope(user.id, user.role), scope] }, select: { id: true } }))) return new Response(null, { status: 404 })
  try {
    await regenerateMasterPdf(id)
    return new Response(null, { status: 204 })
  } catch {
    return Response.json({ error: 'Unable to regenerate the grant report' }, { status: 503 })
  }
}
