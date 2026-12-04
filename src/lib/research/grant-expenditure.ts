import { GrantExpenditureStage as Stage, Prisma, type UserRole } from '@prisma/client'
import prisma from '@/lib/prisma'
import { grantScope } from './grant-access'
import { regenerateMasterPdf } from './masterPdf.service'

type Decision = { from: Stage[]; to: Stage; actor: 'pi' | 'admin' | 'superadmin'; reason?: boolean }
const transitions: Record<string, Decision> = {
  START_PI: { from: ['SUBMITTED'], to: 'PI_REVIEW', actor: 'pi' },
  PI_UPDATE: { from: ['SUBMITTED','PI_REVIEW'], to: 'PI_NEEDS_UPDATE', actor: 'pi', reason: true },
  VERIFY: { from: ['PI_REVIEW'], to: 'PI_VERIFIED', actor: 'pi' },
  FORWARD: { from: ['PI_VERIFIED'], to: 'FORWARDED_TO_ADMIN', actor: 'pi' },
  START_ADMIN: { from: ['FORWARDED_TO_ADMIN'], to: 'ADMIN_REVIEW', actor: 'admin' },
  ADMIN_UPDATE: { from: ['ADMIN_REVIEW'], to: 'ADMIN_NEEDS_UPDATE', actor: 'admin', reason: true },
  ACCEPT: { from: ['ADMIN_REVIEW'], to: 'ACCEPTED', actor: 'admin' },
  REJECT: { from: ['ADMIN_REVIEW'], to: 'REJECTED', actor: 'admin', reason: true },
  PAY: { from: ['ACCEPTED'], to: 'PAID', actor: 'admin' },
  REOPEN: { from: ['ACCEPTED','REJECTED'], to: 'PI_REVIEW', actor: 'superadmin', reason: true },
}

export async function decideGrantExpenditure(user: { id: string; role: UserRole }, grantId: string, billId: string,
  body: { action?: string; reason?: string; paymentReference?: string }) {
  const action = body.action ?? ''
  const rule = Object.hasOwn(transitions, action) ? transitions[action] : undefined
  if (!rule || ![grantId, billId].every(id => /^[a-f\d]{24}$/i.test(id))) return new Response(null, { status: 400 })
  const reason = typeof body.reason === 'string' ? body.reason.trim() : ''
  const admin = user.role === 'ADMIN' || user.role === 'SUPERADMIN'
  if ((rule.actor === 'pi' && user.role !== 'FACULTY') || (rule.actor === 'admin' && !admin) ||
      (rule.actor === 'superadmin' && user.role !== 'SUPERADMIN')) return new Response(null, { status: 403 })
  if (rule.reason && !reason) return Response.json({ error: 'A decision comment is required' }, { status: 400 })
  try {
    const result = await prisma.$transaction(async tx => {
      const bill = await tx.grantInBill.findFirst({ where: { id: billId, grantInId: grantId, isMasterPdf: false, grantIn: { is: grantScope(user.id, user.role) } },
        include: { grantIn: { select: { amountGranted: true, hideFromAdmin: true,
          facultyAuthors: { where: { role: 'FACULTY_PI', verificationStatus: 'ACCEPTED' }, select: { userId: true } } } } } })
      if (!bill) return { status: 404 }
      const piIds = bill.grantIn.facultyAuthors.flatMap(a => a.userId ? [a.userId] : [])
      if (rule.actor === 'pi' && !piIds.includes(user.id)) return { status: 403 }
      if (admin && bill.userId === user.id) return { status: 403 }
      const prior = bill.stage ?? (bill.billStatus === 'PENDING' ? 'SUBMITTED' : bill.billStatus)
      if (!rule.from.includes(prior)) return { status: 409 }
      const data: Prisma.GrantInBillUpdateInput = { stage: rule.to }
      if (action === 'VERIFY') { data.piReviewedAt = new Date(); data.piReviewedById = user.id }
      if (action === 'FORWARD') { data.forwardedAt = new Date(); data.forwardedById = user.id }
      if (action === 'ADMIN_UPDATE' || action === 'PI_UPDATE' || action === 'REOPEN') {
        data.piReviewedAt = null; data.piReviewedById = null; data.forwardedAt = null; data.forwardedById = null
      }
      if (action === 'ACCEPT' || action === 'REJECT') {
        data.billStatus = action === 'ACCEPT' ? 'ACCEPTED' : 'REJECTED'; data.reviewedById = user.id; data.reviewedAt = new Date()
        if (action === 'REJECT') data.rejectionReason = reason
      }
      if (action === 'REOPEN') data.billStatus = 'PENDING'
      if (action === 'PAY') {
        const paid = await tx.grantInBill.aggregate({ where: { grantInId: grantId, isMasterPdf: false, billStatus: 'PAID' }, _sum: { amount: true } })
        const total = Math.round(((paid._sum.amount ?? 0) + (bill.amount ?? 0)) * 100) / 100
        if (bill.grantIn.amountGranted == null || total > bill.grantIn.amountGranted) return { status: 409 }
        await tx.grantIn.update({ where: { id: grantId, amountGranted: bill.grantIn.amountGranted }, data: { usedAmount: total } })
        data.billStatus = 'PAID'; data.paidAt = new Date(); data.paidById = user.id
        if (typeof body.paymentReference === 'string') data.paymentReference = body.paymentReference.trim()
      }
      const updated = await tx.grantInBill.update({ where: { id: billId, updatedAt: bill.updatedAt }, data })
      if (reason) await tx.grantExpenditureComment.create({ data: { billId, authorId: user.id, authorRole: user.role, comment: reason, commentType: action } })
      await tx.auditLog.create({ data: { resourceType: 'GrantInBill', resourceId: billId, actorId: user.id, actorRole: user.role,
        action: 'EXPENDITURE_' + action, reason: reason || null, oldValue: { stage: prior }, newValue: { stage: rule.to } } })
      const recipients = new Set([bill.userId, ...piIds])
      if (action === 'FORWARD') for (const admin of await tx.user.findMany({ where: { role: { in: bill.grantIn.hideFromAdmin ? ['SUPERADMIN'] : ['ADMIN','SUPERADMIN'] } }, select: { id: true } })) recipients.add(admin.id)
      recipients.delete(user.id)
      if (recipients.size) await tx.notification.createMany({ data: [...recipients].map(userId => ({ userId, type: 'GRANT_EXPENDITURE',
        title: 'Grant expenditure updated', message: [bill.title || 'Expenditure', rule.to.replaceAll('_',' '), reason].filter(Boolean).join(' · '),
        link: '/dashboard/grant/' + grantId + '/expenditure' })) })
      return { status: 200, bill: updated }
    })
    if (result.status !== 200) return Response.json({ error: 'Action unavailable for this record or review stage' }, { status: result.status })
    if (action === 'ACCEPT' || action === 'REOPEN') await regenerateMasterPdf(grantId).catch(() => console.error('Expense report regeneration failed', grantId))
    return Response.json({ bill: result.bill })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && ['P2025','P2034'].includes(error.code)) return new Response(null, { status: 409 })
    throw error
  }
}
