import { billScope, grantScope } from '@/lib/research/grant-access'
import { NextRequest, NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import { UserRole } from '@prisma/client'
import { auth } from '@/lib/auth'

export async function GET(req: NextRequest) {
  try {
    const session = await auth()
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })

    if (!session?.user?.email) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    // Get user with role
    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
      select: { id: true, role: true }
    })

    if (!user) {
      return NextResponse.json(
        { error: 'User not found' },
        { status: 404 }
      )
    }

    // Build filter based on user role
    if (user.role === UserRole.EDITOR) return NextResponse.json({ error: 'Financial statistics are restricted' }, { status: 403 })
    const roleFilter = grantScope(user.id, user.role)
    // Get counts by grant status
    const grantStatusCounts = await prisma.grantIn.groupBy({
      by: ['grantInStatus'],
      where: roleFilter,
      _count: {
        id: true
      }
    })

    // Get total counts
    const [publicCount, privateCount] = await Promise.all([
      prisma.grantIn.count({ where: { AND: [roleFilter, { isPublic: true }] } }),
      prisma.grantIn.count({ where: { AND: [roleFilter, { isPublic: false }] } }),
    ])

    const total = publicCount + privateCount

    // Get total financial stats
    const financials = await prisma.grantIn.aggregate({
      where: roleFilter,
      _sum: {
        amountGranted: true,
        usedAmount: true
      },
      _avg: {
        amountGranted: true,
        usedAmount: true
      }
    })

    const billCounts = await prisma.grantInBill.groupBy({ by: ['billStatus'], where: { AND: [billScope(user.id, user.role), { isMasterPdf: false }] },
      _count: { id: true }, _sum: { amount: true } })
    const paidAmount = billCounts.find(row => row.billStatus === "PAID")?._sum.amount ?? 0
    const stages = await prisma.grantInBill.groupBy({ by: ['stage'], where: { AND: [billScope(user.id, user.role), { isMasterPdf: false }] }, _sum: { amount: true }, _count: { id: true } })
    return NextResponse.json({
      data: {
        total,
        reviewStages: stages.filter(s => s.stage).map(s => ({ stage: s.stage, count: s._count.id, amount: s._sum.amount ?? 0 })),
        billCounts: billCounts.map(row => ({ status: row.billStatus, count: row._count.id, amount: row._sum.amount ?? 0 })),
        publicCount,
        privateCount,
        grantStatusCounts: grantStatusCounts.map(s => ({
          status: s.grantInStatus,
          count: s._count.id
        })),
        financials: {
          totalAmountGranted: financials._sum.amountGranted || 0,
          totalUsedAmount: paidAmount,
          avgAmountGranted: financials._avg.amountGranted || 0,
          avgUsedAmount: total ? paidAmount / total : 0
        }
      }
    })

  } catch (error) {
    console.error('Error fetching grant stats:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
