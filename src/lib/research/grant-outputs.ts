import { Prisma, PublicationType } from '@prisma/client'
import prisma from '@/lib/prisma'

const targets = {
  JOURNAL: 'journalId', BOOKCHAPTER: 'bookChapterId', CONFERENCE: 'conferenceId',
  COPYRIGHT: 'copyrightId', PATENT: 'patentId',
} as const

export function outputId(type: PublicationType, body: Record<string, unknown>) {
  const field = targets[type]
  const id = body[field]
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) return null
  return Object.values(targets).some(key => key !== field && body[key] != null) ? null : id
}

export function visibleGrantOutputs(userId: string, role: string): Prisma.GrantInMappingWhereInput {
  const staff = role === 'SUPERADMIN' || role === 'EDITOR'
  const versioned = { AND: [
    { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] },
    ...(staff ? [] : [{ OR: [{ createdById: userId },
      { studentAuthors: { some: { userId, OR: [{ removedAt: null }, { removedAt: { isSet: false } }] } } },
      { facultyAuthors: { some: { userId, OR: [{ removedAt: null }, { removedAt: { isSet: false } }] } } }] }]),
  ] }
  const member = role === 'STUDENT' ? { studentAuthors: { some: { userId } } } : { facultyAuthors: { some: { userId } } }
  const general = staff || role === 'ADMIN'
  const permissions: Partial<Record<PublicationType, Prisma.GrantInMappingWhereInput>> = {
    PATENT: { patent: { is: general ? {} : { OR: [member, { isPublic: true, patentStatus: 'GRANTED' }] } } },
    COPYRIGHT: { copyright: { is: general ? {} : { OR: [member, { isPublic: true, copyrightStatus: 'PUBLISHED' }] } } },
    CONFERENCE: { conference: { is: general ? {} : { OR: [member, { isPublic: true, conferenceStatus: 'PUBLISHED' }] } } },
  }
  if (role !== 'ADMIN') {
    permissions.JOURNAL = { journal: { is: versioned } }
    permissions.BOOKCHAPTER = { bookChapter: { is: versioned } }
  }
  return {
    ...(role === 'ADMIN' && { grantIn: { is: { hideFromAdmin: false } } }),
    OR: Object.entries(permissions).map(([key, permission]) => {
      const publicationType = key as PublicationType
      return { publicationType, ...permission, AND: Object.values(targets)
        .filter(field => field !== targets[publicationType])
        .map(field => ({ OR: [{ [field]: null }, { [field]: { isSet: false } }] })) }
    }),
  }
}

export async function canLinkOutput(userId: string, role: string, type: PublicationType, id: string) {
  const elevated = role === 'SUPERADMIN' || role === 'ADMIN'
  const members = { OR: [{ studentAuthors: { some: { userId } } }, { facultyAuthors: { some: { userId } } }] }
  const where = { id, ...(elevated ? {} : members) }
  const select = { id: true }
  if (type === 'JOURNAL' || type === 'BOOKCHAPTER') {
    if (role === 'ADMIN') return false
    const active = { OR: [{ removedAt: null }, { removedAt: { isSet: false } }] }
    const where = { id, AND: [{ OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] },
      ...(elevated ? [] : [{ OR: [{ studentAuthors: { some: { userId, ...active } } }, { facultyAuthors: { some: { userId, ...active } } }] }])] }
    return Boolean(type === 'JOURNAL' ? await prisma.journalPaper.findFirst({ where, select }) : await prisma.bookChapter.findFirst({ where, select }))
  }
  if (type === 'PATENT') return Boolean(await prisma.patent.findFirst({ where, select }))
  if (type === 'COPYRIGHT') return Boolean(await prisma.copyright.findFirst({ where, select }))
  return Boolean(await prisma.conference.findFirst({ where, select }))
}
