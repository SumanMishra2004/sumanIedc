import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { grantScope } from '@/lib/research/grant-access'
import { readGrantFile, removeGrantFile, storeGrantFile } from '@/lib/research/grant-file-storage'

async function access(id: string, write: boolean) {
  const user = (await auth())?.user
  if (!user?.id) return { error: new Response(null, { status: 401 }) }
  if (user.role === 'EDITOR' || (write && user.role === 'STUDENT')) return { error: new Response(null, { status: 403 }) }
  const where = { ...grantScope(user.id, user.role), id,
    ...(write && user.role === 'FACULTY' && { facultyAuthors: { some: { userId: user.id, verificationStatus: 'ACCEPTED' as const, role: 'FACULTY_PI' as const } } }) }
  if (!/^[a-f\d]{24}$/i.test(id) || !await prisma.grantIn.findFirst({ where, select: { id: true } })) return { error: new Response(null, { status: 404 }) }
  return { user, where }
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const actor = await access(id, false)
  if (actor.error) return actor.error
  const version = new URL(req.url).searchParams.get('version')
  if (!version) return Response.json({ documents: await prisma.grantInDocument.findMany({ where: { grantInId: id },
    orderBy: { version: 'desc' }, select: { version: true, uploadedById: true, createdAt: true } }) })
  if (!/^[1-9]\d{0,8}$/.test(version)) return new Response(null, { status: 400 })
  const doc = await prisma.grantInDocument.findUnique({ where: { grantInId_version: { grantInId: id, version: Number(version) } } })
  if (!doc) return new Response(null, { status: 404 })
  const file = await readGrantFile(doc.storageBucketId, doc.fileId)
  if (!file.ok) return new Response(null, { status: 502 })
  return new Response(file.body, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment', 'Cache-Control': 'private, no-store' } })
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const actor = await access(id, true)
  if (actor.error) return actor.error
  const file = (await req.formData()).get('file')
  if (!(file instanceof File) || file.type !== 'application/pdf' || file.size > 10 * 1024 * 1024 || await file.slice(0,5).text() !== '%PDF-') {
    return Response.json({ error: 'Select a PDF up to 10 MB' }, { status: 400 })
  }
  const stored = await storeGrantFile(file)
  try {
    const doc = await prisma.$transaction(async tx => {
      await tx.grantIn.update({ where: actor.where, data: { updatedAt: new Date() } })
      const previous = await tx.grantInDocument.findFirst({ where: { grantInId: id }, orderBy: { version: 'desc' } })
      const version = (previous?.version ?? 0) + 1
      await tx.grantInDocument.create({ data: { ...stored, grantInId: id, uploadedById: actor.user.id, version } })
      await tx.auditLog.create({ data: { resourceType: 'GrantIn', resourceId: id, actorId: actor.user.id, actorRole: actor.user.role,
        action: 'GRANT_DOCUMENT_UPLOADED', newValue: { version } } })
      return { version }
    })
    return Response.json(doc, { status: 201 })
  } catch {
    await removeGrantFile(stored.storageBucketId, stored.fileId)
    return Response.json({ error: 'Document changed during upload. Retry.' }, { status: 409 })
  }
}
