import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { GrantInRole, BillStatus, UserRole } from '@prisma/client'
import { removeGrantFile } from '@/lib/research/grant-file-storage'
import { grantScope } from '@/lib/research/grant-access'
import { decideGrantExpenditure } from '@/lib/research/grant-expenditure'
import { z } from 'zod'

export async function PATCH(req: NextRequest, ctx: { params: Promise<{ id: string; billId: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  const { id, billId } = await ctx.params
  return decideGrantExpenditure({ id: user.id, role: user.role as UserRole }, id, billId, await req.json())
}
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; billId: string }> },
) {
  try {
    const session = await auth()
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { id: grantId, billId } = await params
    const userRole = session.user.role as UserRole
    const userId   = session.user.id

    const bill = await prisma.grantInBill.findUnique({
      where: { id: billId, grantIn: { is: grantScope(userId, userRole) } },
      include: {
        grantIn: {
          include: {
            facultyAuthors: { where: { userId, role: { in: [GrantInRole.FACULTY_PI, GrantInRole.FACULTY_COPI] } } },
          },
        },
      },
    })

    if (!bill || bill.grantInId !== grantId || (userRole === UserRole.ADMIN && bill.grantIn.hideFromAdmin)) {
      return NextResponse.json({ error: 'Bill not found' }, { status: 404 })
    }

    if ((bill.stage && bill.stage !== "SUBMITTED") || bill.billStatus !== BillStatus.PENDING || bill.userId !== userId || !['STUDENT','FACULTY'].includes(userRole)) {
      return NextResponse.json({ error: 'Only the submitting member can remove a pending claim' }, { status: 403 })
    }
    await prisma.$transaction(async tx => { await tx.grantExpenditureDocumentVersion.deleteMany({ where: { billId } }); await tx.grantInBill.delete({ where: { id: billId, userId, updatedAt: bill.updatedAt, billStatus: BillStatus.PENDING } }); await tx.auditLog.create({ data: { resourceType: "GrantIn", resourceId: grantId, action: "PENDING_CLAIM_REMOVED", actorId: userId, actorRole: userRole, oldValue: { billId } } }) })
    if (bill.fileId) {
      await removeGrantFile(bill.storageBucketId, bill.fileId).catch((e) =>
        console.error(`Failed to delete bill file ${bill.fileId}`, e),
      )
    }

    return NextResponse.json({ message: 'Bill deleted successfully' })
  } catch (error) {
    console.error('[Bill DELETE]', error)
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 })
  }
}
export async function PUT(req: NextRequest, ctx: { params: Promise<{ id: string; billId: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return new Response(null, { status: 401 })
  if (user.role !== 'STUDENT' && user.role !== 'FACULTY') return new Response(null, { status: 403 })
  const { id, billId } = await ctx.params
  const input = z.object({ amount: z.number().nonnegative().multipleOf(0.01).optional(),
    billDate: z.coerce.date().optional(), customBillType: z.string().trim().max(160).optional(),
    billType: z.enum(['REGISTRATION','TRAVEL','ACCOMMODATION','HARDWARE','SUBSCRIPTION','OTHER']).optional() }).strict().safeParse(await req.json())
  if (!input.success || !Object.keys(input.data).length) return new Response(null, { status: 400 })
  const changed = await prisma.$transaction(async tx => {
    const prior = await tx.grantInBill.findFirst({ where: { id: billId, grantInId: id, userId: user.id, billStatus: 'PENDING',
      isMasterPdf: false, grantIn: { is: grantScope(user.id, user.role) } } })
    if (!prior || (prior.stage && !["SUBMITTED","PI_NEEDS_UPDATE","ADMIN_NEEDS_UPDATE"].includes(prior.stage))) return false
    await tx.grantInBill.update({ where: { id: billId, updatedAt: prior.updatedAt }, data: { ...input.data, stage: prior.stage?.endsWith("NEEDS_UPDATE") ? "PI_REVIEW" : "SUBMITTED" } })
    await tx.auditLog.create({ data: { resourceId: billId, resourceType: 'GrantInBill', actorId: user.id, actorRole: user.role,
      action: 'BILL_UPDATED', oldValue: { amount: prior.amount, billDate: prior.billDate.toISOString(), billType: prior.billType, customBillType: prior.customBillType },
      newValue: JSON.parse(JSON.stringify(input.data)) } })
    return true
  })
  return new Response(null, { status: changed ? 204 : 404 })
}
