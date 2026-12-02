import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { getJournalQueryFilter } from '@/lib/research/journalHelpers'
import { TeacherStatus, JournalStatus, JournalScope, JournalIndexing } from '@prisma/client'

export async function GET(req: NextRequest) {
  try {
    const session = await auth()
    if (!session?.user?.id) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { user } = session
    const sp = req.nextUrl.searchParams
    const userId = sp.get('userId')

    let baseFilter = getJournalQueryFilter(user.id, user.role)

    if (userId) {
      const canViewUserStats =
        ['ADMIN', 'SUPERADMIN', 'EDITOR'].includes(user.role) || userId === user.id
      if (!canViewUserStats) {
        return NextResponse.json(
          { error: 'You do not have permission to view these statistics' },
          { status: 403 }
        )
      }
      baseFilter = {
        OR: [
          { studentAuthors: { some: { userId } } },
          { facultyAuthors: { some: { userId } } },
        ],
      }
    }

    const [
      total,
      publicCount,
      privateCount,
      statusCounts,
      journalStatusCounts,
      scopeCounts,
      indexingCounts,
    ] = await Promise.all([
      prisma.journalPaper.count({ where: baseFilter }),
      prisma.journalPaper.count({ where: { ...baseFilter, isPublic: true } }),
      prisma.journalPaper.count({ where: { ...baseFilter, isPublic: false } }),
      Promise.all(
        Object.values(TeacherStatus).map(async (status) => ({
          status,
          count: await prisma.journalPaper.count({ where: { ...baseFilter, teacherStatus: status } }),
        }))
      ),
      Promise.all(
        Object.values(JournalStatus).map(async (status) => ({
          status,
          count: await prisma.journalPaper.count({ where: { ...baseFilter, journalStatus: status } }),
        }))
      ),
      // scope lives on JournalDetails — filter via relation
      Promise.all(
        Object.values(JournalScope).map(async (scope) => ({
          scope,
          count: await prisma.journalPaper.count({
            where: { ...baseFilter, journalDetails: { is: { scope } } },
          }),
        }))
      ),
      Promise.all(
        Object.values(JournalIndexing).map(async (indexing) => ({
          indexing,
          count: await prisma.journalPaper.count({
            where: { ...baseFilter, journalDetails: { is: { indexing } } },
          }),
        }))
      ),
    ])

    const financialAggregates = await prisma.journalPaper.aggregate({
      where: baseFilter,
      _sum: { registrationFees: true, reimbursement: true },
      _avg: { registrationFees: true, reimbursement: true },
    })

    // impact factor lives on JournalDetails
    const impactFactorAgg = await prisma.journalDetails.aggregate({
      _avg: { impactFactor: true },
    })

    const recentJournals = await prisma.journalPaper.findMany({
      where: baseFilter,
      take: 5,
      orderBy: { createdAt: 'desc' },
      include: { journalDetails: true },
    })

    // Monthly trend (last 12 months)
    const twelveMonthsAgo = new Date()
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12)
    const monthlyJournals = await prisma.journalPaper.findMany({
      where: { ...baseFilter, createdAt: { gte: twelveMonthsAgo } },
      select: { createdAt: true },
    })
    const monthlyMap: Record<string, number> = {}
    monthlyJournals.forEach((j) => {
      const key = j.createdAt.toISOString().slice(0, 7)
      monthlyMap[key] = (monthlyMap[key] ?? 0) + 1
    })
    const monthlyTrend = Object.entries(monthlyMap)
      .map(([month, count]) => ({ month, count }))
      .sort((a, b) => a.month.localeCompare(b.month))

    // Daily trend (last 30 days)
    const thirtyDaysAgo = new Date()
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
    const dailyJournals = await prisma.journalPaper.findMany({
      where: { ...baseFilter, createdAt: { gte: thirtyDaysAgo } },
      select: { createdAt: true },
    })
    const dailyMap: Record<string, number> = {}
    dailyJournals.forEach((j) => {
      const key = j.createdAt.toISOString().slice(0, 10)
      dailyMap[key] = (dailyMap[key] ?? 0) + 1
    })
    const dailyTrend = Object.entries(dailyMap)
      .map(([date, count]) => ({ date, count }))
      .sort((a, b) => a.date.localeCompare(b.date))

    // Weekly trend (last 12 weeks)
    const twelveWeeksAgo = new Date()
    twelveWeeksAgo.setDate(twelveWeeksAgo.getDate() - 84)
    const weeklyJournals = await prisma.journalPaper.findMany({
      where: { ...baseFilter, createdAt: { gte: twelveWeeksAgo } },
      select: { createdAt: true },
    })
    const weeklyMap: Record<string, number> = {}
    weeklyJournals.forEach((j) => {
      const key = getWeekKey(j.createdAt)
      weeklyMap[key] = (weeklyMap[key] ?? 0) + 1
    })
    const weeklyTrend = Object.entries(weeklyMap)
      .map(([week, count]) => ({ week, count }))
      .sort((a, b) => a.week.localeCompare(b.week))

    return NextResponse.json({
      userRole: user.role,
      userId: userId ?? user.id,
      total,
      publicCount,
      privateCount,
      statusCounts: statusCounts.filter((s) => s.count > 0),
      journalStatusCounts: journalStatusCounts.filter((s) => s.count > 0),
      scopeCounts: scopeCounts.filter((s) => s.count > 0),
      indexingCounts: indexingCounts.filter((s) => s.count > 0),
      financials: {
        totalRegistrationFees: financialAggregates._sum.registrationFees ?? 0,
        totalReimbursement: financialAggregates._sum.reimbursement ?? 0,
        avgRegistrationFees: financialAggregates._avg.registrationFees ?? 0,
        avgReimbursement: financialAggregates._avg.reimbursement ?? 0,
        avgImpactFactor: impactFactorAgg._avg.impactFactor ?? 0,
      },
      recentJournals,
      monthlyTrend,
      dailyTrend,
      weeklyTrend,
    })
  } catch (error) {
    console.error('Error fetching journal statistics:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}

function getWeekKey(date: Date): string {
  const year = date.getFullYear()
  const firstDayOfYear = new Date(year, 0, 1)
  const pastDays = (date.getTime() - firstDayOfYear.getTime()) / 86400000
  const week = Math.ceil((pastDays + firstDayOfYear.getDay() + 1) / 7)
  return `${year}-W${String(week).padStart(2, '0')}`
}
