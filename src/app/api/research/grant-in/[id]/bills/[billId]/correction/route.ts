import type { UserRole } from '@prisma/client'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { grantScope } from '@/lib/research/grant-access'
import { grantFileUrl, removeGrantFile, storeGrantFile } from '@/lib/research/grant-file-storage'

export async function POST(req: Request, ctx: { params: Promise<{ id: string; billId: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  if (!['FACULTY','STUDENT','SUPERADMIN','ADMIN'].includes(user.role)) return new Response(null, { status: 403 })
  const { id, billId } = await ctx.params
  const scope = { id: billId, grantInId: id, userId: user.id, isMasterPdf: false, grantIn: { is: grantScope(user.id, user.role) } }
  const bill = await prisma.grantInBill.findFirst({ where: scope })
  if (!bill) return new Response(null, { status: 404 })
  if (bill.stage !== 'PI_NEEDS_UPDATE' && bill.stage !== 'ADMIN_NEEDS_UPDATE') return new Response(null, { status: 409 })
  const form = await req.formData()
  const file = form.get('file'), reason = String(form.get('reason') ?? '').trim()
  if (!(file instanceof File) || file.type !== 'application/pdf' || file.size > 10 * 1024 * 1024 || await file.slice(0,5).text() !== '%PDF-' || !reason) {
    return Response.json({ error: 'A correction note and PDF up to 10 MB are required' }, { status: 400 })
  }
  const stored = await storeGrantFile(file)
  try {
    await prisma.$transaction(async tx => {
      const previous = await tx.grantExpenditureDocumentVersion.findFirst({ where: { billId }, orderBy: { versionNumber: 'desc' } })
      if (!previous) await tx.grantExpenditureDocumentVersion.create({ data: { billId, fileId: bill.fileId, storageBucketId: bill.storageBucketId,
        uploadedById: user.id, versionNumber: 1, createdAt: bill.createdAt } })
      await tx.grantExpenditureDocumentVersion.create({ data: { billId, ...stored, uploadedById: user.id, versionNumber: (previous?.versionNumber ?? 1) + 1, changeReason: reason } })
      await tx.grantInBill.update({ where: { ...scope, updatedAt: bill.updatedAt }, data: { ...stored, fileUrl: grantFileUrl(id, stored.fileId),
        stage: 'PI_REVIEW', piReviewedAt: null, piReviewedById: null, forwardedAt: null, forwardedById: null } })
      await tx.grantExpenditureComment.create({ data: { billId, authorId: user.id, authorRole: user.role as UserRole, comment: reason, commentType: 'CORRECTION' } })
      await tx.auditLog.create({ data: { resourceType: 'GrantInBill', resourceId: billId, actorId: user.id, actorRole: user.role,
        action: 'EXPENDITURE_RESUBMITTED', reason, oldValue: { stage: bill.stage }, newValue: { stage: 'PI_REVIEW' } } })
      const pis = await tx.grantInTeacherAuthor.findMany({ where: { grantInId: id, role: 'FACULTY_PI', verificationStatus: 'ACCEPTED', userId: { not: null } } })
      if (pis.length) await tx.notification.createMany({ data: pis.map(pi => ({ userId: pi.userId!, type: 'GRANT_EXPENDITURE', title: 'Corrected expenditure',
        message: reason, link: '/dashboard/grant/' + id + '/expenditure' })) })
    })
    return Response.json({ stage: 'PI_REVIEW' })
  } catch {
    await removeGrantFile(stored.storageBucketId, stored.fileId)
    return Response.json({ error: 'Submission changed. Reload and retry.' }, { status: 409 })
  }
}
