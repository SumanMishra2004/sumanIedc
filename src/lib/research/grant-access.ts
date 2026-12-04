import type { Prisma } from '@prisma/client'

export const activeGrant: Prisma.GrantInWhereInput = { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] }
export function grantScope(userId: string, role: string, _editorial = false): Prisma.GrantInWhereInput {
  if (role === 'SUPERADMIN') return activeGrant
  if (role === 'ADMIN') return { AND: [activeGrant, { hideFromAdmin: false }] }
  if (role !== 'FACULTY' && role !== 'STUDENT') return { AND: [{ id: { in: [] } }] }
  return { AND: [activeGrant, role === 'FACULTY'
    ? { facultyAuthors: { some: { userId, verificationStatus: 'ACCEPTED' } } }
    : { studentAuthors: { some: { userId } } }] }
}

export function billScope(userId: string, role: string): Prisma.GrantInBillWhereInput {
  const grantIn = { is: grantScope(userId, role) }
  if (role === 'ADMIN') return { grantIn, OR: [{ isMasterPdf: true }, { stage: { in: ['FORWARDED_TO_ADMIN','ADMIN_REVIEW','ADMIN_NEEDS_UPDATE','ACCEPTED','REJECTED','PAID'] } }, { billStatus: { in: ['ACCEPTED','REJECTED','PAID'] } }] }
  if (role === 'STUDENT') return { grantIn, userId, isMasterPdf: false }
  if (role === 'FACULTY') return { grantIn, OR: [{ userId, isMasterPdf: false }, { grantIn: { is: {
    facultyAuthors: { some: { userId, verificationStatus: 'ACCEPTED', role: { in: ['FACULTY_PI', 'FACULTY_COPI'] } } },
  } } }] }
  return { grantIn }
}
