import 'server-only'
import { cache } from 'react'
import prisma from '@/lib/prisma'

export const getJournalDashboardActor = cache((id: string) => prisma.user.findUnique({
  where: { id }, select: { id: true, name: true, email: true, role: true },
}))
