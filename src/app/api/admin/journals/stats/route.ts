import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { isEditorOrHigher } from '@/lib/auth/permissions'

async function requireEditorOrHigher() {
  const session = await auth()
  if (!session?.user?.id) return { session: null, status: 401 as const }
  if (!isEditorOrHigher(session.user.role)) return { session: null, status: 403 as const }
  return { session, status: 200 as const }
}

export async function GET(_req: NextRequest) {
  try {
    const { session, status } = await requireEditorOrHigher()
    if (!session) {
      return NextResponse.json(
        { error: status === 401 ? 'Unauthorized' : 'Forbidden — EDITOR access required' },
        { status }
      )
    }

    const [
      total,
      publicCount,
      privateCount,
      teacherStatusGroups,
      journalStatusGroups,
      indexingGroups,
      quartileGroups,
      scopeGroups,
      impactFactorAggregate,
      studentAuthorDepts,
      facultyAuthorDepts,
      journalsForTrend,
    ] = await Promise.all([
      prisma.journalPaper.count(),
      prisma.journalPaper.count({ where: { isPublic: true } }),
      prisma.journalPaper.count({ where: { isPublic: false } }),

      prisma.journalPaper.groupBy({ by: ['teacherStatus'], _count: { id: true } }),
      prisma.journalPaper.groupBy({ by: ['journalStatus'], _count: { id: true } }),

      // These live on JournalDetails — group there
      prisma.journalDetails.groupBy({ by: ['indexing'], _count: { id: true } }),
      prisma.journalDetails.groupBy({ by: ['quartile'], _count: { id: true } }),
      prisma.journalDetails.groupBy({ by: ['scope'], _count: { id: true } }),

      prisma.journalDetails.aggregate({
        _avg: { impactFactor: true },
        _max: { impactFactor: true },
        where: { impactFactor: { not: null } },
      }),

      prisma.journalStudentAuthor.findMany({
        include: { user: { select: { department: true } } },
      }),
      prisma.journalTeacherAuthor.findMany({
        include: { user: { select: { department: true } } },
      }),

      prisma.journalPaper.findMany({
        where: {
          createdAt: {
            gte: (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d })(),
          },
        },
        select: { createdAt: true, teacherStatus: true },
      }),
    ])

    // Department aggregation
    const deptMap = new Map<string, number>()
    for (const a of studentAuthorDepts) {
      const dept = a.user?.department ?? 'Unknown'
      deptMap.set(dept, (deptMap.get(dept) ?? 0) + 1)
    }
    for (const a of facultyAuthorDepts) {
      const dept = a.user?.department ?? 'Unknown'
      deptMap.set(dept, (deptMap.get(dept) ?? 0) + 1)
    }
    const departmentCounts = Array.from(deptMap.entries())
      .map(([department, count]) => ({ department, count }))
      .sort((a, b) => b.count - a.count)

    // Monthly trend
    const monthlyMap = new Map<string, { total: number; published: number }>()
    for (const j of journalsForTrend) {
      const key = `${j.createdAt.getFullYear()}-${String(j.createdAt.getMonth() + 1).padStart(2, '0')}`
      const existing = monthlyMap.get(key) ?? { total: 0, published: 0 }
      existing.total++
      if (j.teacherStatus === 'PUBLISHED') existing.published++
      monthlyMap.set(key, existing)
    }
    const monthlyTrend = Array.from(monthlyMap.entries())
      .map(([month, data]) => ({ month, count: data.total, published: data.published }))
      .sort((a, b) => a.month.localeCompare(b.month))

    return NextResponse.json({
      total,
      publicCount,
      privateCount,
      avgImpactFactor:
        impactFactorAggregate._avg.impactFactor != null
          ? Math.round(impactFactorAggregate._avg.impactFactor * 100) / 100
          : null,
      maxImpactFactor:
        impactFactorAggregate._max.impactFactor != null
          ? Math.round(impactFactorAggregate._max.impactFactor * 100) / 100
          : null,
      teacherStatusCounts: teacherStatusGroups.map((g) => ({ status: g.teacherStatus, count: g._count.id })),
      journalStatusCounts: journalStatusGroups.map((g) => ({ status: g.journalStatus, count: g._count.id })),
      indexingCounts: indexingGroups.map((g) => ({ indexing: g.indexing, count: g._count.id })),
      quartileCounts: quartileGroups.map((g) => ({ quartile: g.quartile, count: g._count.id })),
      scopeCounts: scopeGroups.map((g) => ({ scope: g.scope, count: g._count.id })),
      departmentCounts,
      monthlyTrend,
    })
  } catch (error) {
    console.error('Error fetching admin journal stats:', error)
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 })
  }
}
