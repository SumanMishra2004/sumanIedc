import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { publicSnapshot, type JournalFilters, type requestListFilters } from '@/lib/validations/journal-workflow'
import { isEditorial, journalAccess, requireJournal, type JournalActor } from './journal-access'
import { activeAuthor, authorSnapshot, journalSnapshot, paperInclude, readJournal, requestClarifications, type JournalRecord } from './journal-store'

const activePaper: Prisma.JournalPaperWhereInput = { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] }
const legacyPaper: Prisma.JournalPaperWhereInput = {
  OR: [{ migrationState: { in: ['PENDING_BACKFILL', 'NEEDS_REMEDIATION'] } }, { createdById: { isSet: false }, submittedAt: { isSet: false } }],
}
const awaitingPi: Prisma.JournalPaperWhereInput = { migrationState: { not: 'PENDING_BACKFILL' }, currentPiVerification: { is: { status: 'PENDING' } } }
const awaitingReview: Prisma.JournalPaperWhereInput = {
  migrationState: { not: 'PENDING_BACKFILL' },
  currentPiVerification: { is: { status: 'ACCEPTED' } },
  currentEditorialReview: { is: { status: { in: ['PENDING', 'UNDER_REVIEW'] } } },
}
export const pagination = (page: number, limit: number, total: number) => ({
  page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total, hasPreviousPage: page > 1,
})
export type JournalPagination = ReturnType<typeof pagination>

export function privateFilter(actor: JournalActor, filters: JournalFilters): Prisma.JournalPaperWhereInput {
  const staff = isEditorial(actor.role)
  const ownMembership: Prisma.JournalPaperWhereInput = { OR: [
    { studentAuthors: { some: { userId: actor.id, ...activeAuthor } } },
    { facultyAuthors: { some: { userId: actor.id, ...activeAuthor } } },
  ] }
  requireJournal(actor.role !== 'ADMIN', 403, 'FORBIDDEN', 'Admin access is limited to aggregate journal statistics')
  requireJournal(staff || !['editorial', 'awaitingPi', 'legacy', 'all'].includes(filters.scope ?? ''), 403, 'FORBIDDEN', 'This journal queue requires editorial access')
  requireJournal(filters.deleted === 'active' || actor.role === 'SUPERADMIN', 403, 'FORBIDDEN', 'Only Superadmin can access deleted journals')
  const where: Prisma.JournalPaperWhereInput[] = []
  if (filters.deleted === 'active') where.push(activePaper)
  if (filters.deleted === 'deleted') where.push({ deletedAt: { isSet: true, not: null } })
  if (!staff) where.push({ OR: [{ createdById: actor.id }, ownMembership] })
  if (filters.scope === 'created') where.push({ createdById: actor.id })
  if (filters.scope === 'author') where.push(ownMembership)
  if (filters.scope === 'lead') where.push({ studentAuthors: { some: { userId: actor.id, role: 'TEAM_LEAD', ...activeAuthor } } })
  if (filters.scope === 'pi' || filters.scope === 'piQueue') where.push({ facultyAuthors: { some: { userId: actor.id, role: 'PI', ...activeAuthor } } })
  if (filters.scope === 'piQueue') where.push({ currentPiVerification: { is: { status: 'PENDING', assignedPiId: actor.id } } })
  if (filters.scope === 'editorial') where.push(awaitingReview)
  if (filters.scope === 'awaitingPi') where.push(awaitingPi)
  if (filters.scope === 'legacy') where.push(legacyPaper)
  if (filters.authorId) where.push({ OR: [
    { studentAuthors: { some: { userId: filters.authorId, ...activeAuthor } } },
    { facultyAuthors: { some: { userId: filters.authorId, ...activeAuthor } } },
  ] })
  if (filters.piId) where.push({ facultyAuthors: { some: { userId: filters.piId, role: 'PI', ...activeAuthor } } })
  if (filters.state) where.push({ publicationState: filters.state })
  if (filters.review) where.push({ currentEditorialReview: { is: { status: filters.review } } })
  if (filters.query) where.push({ OR: [
    { title: { contains: filters.query, mode: 'insensitive' } },
    { doi: { contains: filters.query, mode: 'insensitive' } },
    { journalDetails: { is: { journalName: { contains: filters.query, mode: 'insensitive' } } } },
  ] })
  if (filters.from || filters.to) where.push({ createdAt: {
    ...(filters.from ? { gte: new Date(filters.from) } : {}),
    ...(filters.to ? { lte: new Date(filters.to + 'T23:59:59.999Z') } : {}),
  } })
  return { AND: where }
}

function summary(row: JournalRecord) {
  return {
    id: row.id, title: row.title, journalName: row.journalDetails.journalName,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    doi: row.doi, publisher: row.journalDetails.publisher, publicationDate: row.publicationDate?.toISOString() ?? null,
    authors: [...row.studentAuthors, ...row.facultyAuthors].map(author => ({ id: author.id, name: author.nameSnapshot })),
    publicationState: row.publicationState, migrationState: row.migrationState, submitted: Boolean(row.submittedAt),
    deleted: Boolean(row.deletedAt), piStatus: row.currentPiVerification?.status ?? null,
    editorialStatus: row.currentEditorialReview?.status ?? null, publishedVersionId: row.publishedVersionId,
    contentRevision: row.contentRevision, revision: row.writeRevision,
  }
}

function journalOrder(filters: JournalFilters): Prisma.JournalPaperOrderByWithRelationInput[] {
  return [
    filters.sort === 'title' ? { title: 'asc' } : filters.sort === 'updated' ? { updatedAt: 'desc' } : { createdAt: filters.sort === 'oldest' ? 'asc' : 'desc' }, { id: 'asc' },
  ]
}

export async function listJournals(actor: JournalActor, filters: JournalFilters) {
  const where = privateFilter(actor, filters)
  const orderBy = journalOrder(filters)
  const [items, total] = await Promise.all([
    prisma.journalPaper.findMany({ where, include: paperInclude, skip: (filters.page - 1) * filters.limit, take: filters.limit, orderBy }),
    prisma.journalPaper.count({ where }),
  ])
  return { data: items.map(summary), meta: pagination(filters.page, filters.limit, total) }
}

export function exportJournalRows(actor: JournalActor, filters: JournalFilters, all: boolean) {
  const where = privateFilter(actor, filters)
  const orderBy = journalOrder(filters)
  return {
    async *[Symbol.asyncIterator]() {
      const take = all ? 100 : filters.limit
      let skip = all ? 0 : (filters.page - 1) * filters.limit
      for (;;) {
        const journals = await prisma.journalPaper.findMany({ where, orderBy, skip, take, include: paperInclude })
        for (const journal of journals) yield summary(journal)
        if (!all || journals.length < take) break
        skip += take
      }
    },
  }
}

export async function authorizedJournal(actor: JournalActor, id: string) {
  const paper = await readJournal(prisma, id)
  requireJournal(journalAccess(actor, paper).view, 404, 'NOT_FOUND', 'Journal not found')
  return paper
}

export async function journalDetail(actor: JournalActor, id: string) {
  const paper = await authorizedJournal(actor, id)
  const access = journalAccess(actor, paper)
  const snapshot = journalSnapshot(paper)
  const liveVersion = paper.publishedVersionId ? await prisma.journalVersion.findFirst({
    where: { id: paper.publishedVersionId, journalId: id }, select: { number: true, contentRevision: true },
  }) : null
  return {
    ...summary(paper), access, liveVersion,
    paper: {
      title: snapshot.title, abstract: snapshot.abstract, keywords: snapshot.keywords, doi: snapshot.doi,
      publicationDate: snapshot.publicationDate, paperLink: snapshot.paperLink, coverImage: snapshot.coverImage,
      documentUrl: snapshot.documentUrl, volume: snapshot.volume, issue: snapshot.issue,
      registrationFees: snapshot.registrationFees, reimbursement: snapshot.reimbursement,
    },
    venue: snapshot.venue,
    students: paper.studentAuthors.map(authorSnapshot),
    faculty: paper.facultyAuthors.map(authorSnapshot),
    piDecision: paper.currentPiVerification && {
      status: paper.currentPiVerification.status, comment: paper.currentPiVerification.decisionComment,
      decidedAt: paper.currentPiVerification.decidedAt?.toISOString() ?? null,
    },
    editorialDecision: paper.currentEditorialReview && {
      status: paper.currentEditorialReview.status, comment: paper.currentEditorialReview.decisionComment,
      decidedAt: paper.currentEditorialReview.decidedAt?.toISOString() ?? null,
    },
  }
}
export type JournalSummary = ReturnType<typeof summary>
export type JournalDetail = Awaited<ReturnType<typeof journalDetail>>

const versionSelection = {
  id: true, number: true, source: true, reason: true, createdAt: true, contentRevision: true, sourceRequestId: true,
} satisfies Prisma.JournalVersionSelect
const requestSelection = {
  id: true, journalId: true, requesterId: true, type: true, upgradeTarget: true, description: true,
  reason: true, proposedChanges: true, status: true, reviewerId: true, decisionComment: true,
  createdAt: true, updatedAt: true, decidedAt: true, requester: { select: { name: true } }, journal: { select: { title: true } },
} satisfies Prisma.JournalRequestSelect
const historyResources = ['authors', 'versions', 'audit', 'requests', 'pi', 'editorial', 'publication'] as const
export const historyResource = z.enum(historyResources)

export async function journalHistory(actor: JournalActor, id: string, resource: z.infer<typeof historyResource>, page: number, limit: number) {
  const paper = await authorizedJournal(actor, id)
  const paging = { skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }] }
  if (resource === 'authors') return { data: [...paper.studentAuthors, ...paper.facultyAuthors].slice(paging.skip, paging.skip + limit).map(authorSnapshot), meta: pagination(page, limit, paper.studentAuthors.length + paper.facultyAuthors.length) }
  const wrap = <T>(data: T, total: number) => ({ data, meta: pagination(page, limit, total) })
  const where = { journalId: id }
  if (resource === 'versions') {
    const [data, total] = await Promise.all([prisma.journalVersion.findMany({ where, ...paging, select: versionSelection }), prisma.journalVersion.count({ where })])
    return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })), total)
  }
  if (resource === 'requests') {
    const criteria = { ...where, ...(isEditorial(actor.role) ? {} : { requesterId: actor.id }) }
    const [data, total] = await Promise.all([prisma.journalRequest.findMany({ where: criteria, ...paging, select: requestSelection }), prisma.journalRequest.count({ where: criteria })])
    return wrap(await serializeRequests(data), total)
  }
  if (resource === 'pi') {
    const [data, total] = await Promise.all([
      prisma.journalPiVerification.findMany({ where, ...paging, select: { id: true, assignedPiId: true, status: true, decidedById: true, decisionComment: true, decidedAt: true, supersededAt: true, createdAt: true } }),
      prisma.journalPiVerification.count({ where }),
    ])
    return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString(), supersededAt: row.supersededAt?.toISOString() })), total)
  }
  if (resource === 'editorial') {
    const [data, total] = await Promise.all([
      prisma.journalEditorialReview.findMany({ where, ...paging, select: { id: true, status: true, contentRevision: true, reviewerId: true, decisionComment: true, decidedAt: true, createdAt: true } }),
      prisma.journalEditorialReview.count({ where }),
    ])
    return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() })), total)
  }
  requireJournal(isEditorial(actor.role), 403, 'FORBIDDEN', 'Audit history requires editorial access')
  const criteria: Prisma.JournalAuditEventWhereInput = resource === 'publication' ? { ...where, action: { in: ['PUBLISHED', 'UNPUBLISHED', 'SOFT_DELETED', 'RESTORED', 'LEGACY_MIGRATED'] } } : where
  const [data, total] = await Promise.all([
    prisma.journalAuditEvent.findMany({ where: criteria, ...paging, select: { id: true, actorId: true, actorRole: true, action: true, versionId: true, targetId: true, comment: true, changes: true, createdAt: true } }),
    prisma.journalAuditEvent.count({ where: criteria }),
  ])
  return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })), total)
}

async function serializeRequests(rows: Prisma.JournalRequestGetPayload<{ select: typeof requestSelection }>[]) {
  const clarifications = await requestClarifications(prisma, rows.map(row => row.id))
  return rows.map(row => ({
    ...row, clarification: clarifications.get(row.id) ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null,
  }))
}

export async function requestsForActor(actor: JournalActor, filters: z.infer<typeof requestListFilters>) {
  const { page, limit, query, queue, type, status } = filters
  const editorialQueue = queue === 'editorial'
  requireJournal(!editorialQueue || isEditorial(actor.role), 403, 'FORBIDDEN', 'The request queue is restricted to Editors')
  const access: Prisma.JournalRequestWhereInput = editorialQueue ? { status: { in: ['PENDING', 'UNDER_REVIEW'] } } : { requesterId: actor.id }
  const where: Prisma.JournalRequestWhereInput = {
    AND: [access, {
      journal: { is: activePaper }, ...(type ? { type } : {}), ...(status ? { status } : {}),
      ...(query ? { OR: [
        { description: { contains: query, mode: 'insensitive' } },
        { journal: { is: { title: { contains: query, mode: 'insensitive' } } } },
      ] } : {}),
    }],
  }
  const [items, total] = await Promise.all([
    prisma.journalRequest.findMany({ where, select: requestSelection, skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    prisma.journalRequest.count({ where }),
  ])
  return { data: await serializeRequests(items), meta: pagination(page, limit, total) }
}
export type JournalRequestView = Awaited<ReturnType<typeof serializeRequests>>[number]

export async function requestDetails(actor: JournalActor, id: string, requestId: string) {
  await authorizedJournal(actor, id)
  const request = await prisma.journalRequest.findFirst({
    where: { id: requestId, journalId: id, ...(isEditorial(actor.role) ? {} : { requesterId: actor.id }) }, select: requestSelection,
  })
  requireJournal(request, 404, 'NOT_FOUND', 'Request not found')
  return (await serializeRequests([request]))[0]
}

export async function versionDetail(actor: JournalActor, id: string, versionId: string) {
  const paper = await authorizedJournal(actor, id)
  const version = await prisma.journalVersion.findFirst({
    where: { id: versionId === 'current' ? paper.publishedVersionId ?? '000000000000000000000000' : versionId, journalId: id },
    select: { ...versionSelection, snapshot: true, auditEvents: { where: { action: 'PUBLISHED' }, take: 1, orderBy: { createdAt: 'asc' }, select: { createdAt: true } } },
  })
  requireJournal(version, 404, 'NOT_FOUND', 'Version not found')
  const snapshot = isEditorial(actor.role) ? version.snapshot : publicSnapshot.parse(version.snapshot)
  return {
    id: version.id, number: version.number, source: version.source, createdAt: version.createdAt.toISOString(),
    publishedAt: version.auditEvents[0]?.createdAt.toISOString() ?? null, snapshot,
  }
}

const publicResult = z.object({ id: z.string(), snapshot: publicSnapshot, version: z.number() })
const publicFacet = z.array(z.object({ data: z.array(publicResult), count: z.array(z.object({ total: z.number() })) }))
export type PublicJournal = z.infer<typeof publicResult>

type PublicFilters = Pick<JournalFilters, 'page' | 'limit' | 'query' | 'from' | 'to' | 'sort'>
export async function publicJournals(filters: PublicFilters, id?: string) {
  const { query, sort, page, limit, from, to } = filters
  const match: Prisma.InputJsonObject = {
    ...(query ? { $or: ['title', 'abstract', 'doi', 'venue.journalName', 'venue.publisher'].map(field => ({
      ['live.snapshot.' + field]: { $regex: query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), $options: 'i' },
    })) } : {}),
    ...(from || to ? { 'live.snapshot.publicationDate': { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}),
  }
  const pipeline: Prisma.InputJsonObject[] = [
    { $match: { publicationState: 'PUBLISHED', deletedAt: null, publishedVersionId: { $type: 'objectId' }, ...(id ? { _id: { $oid: id } } : {}) } },
    { $lookup: { from: 'journal_versions', localField: 'publishedVersionId', foreignField: '_id', as: 'live' } },
    { $unwind: '$live' },
    { $match: { $expr: { $eq: ['$_id', '$live.journalId'] }, ...match } },
    { $sort: sort === 'title' ? { 'live.snapshot.title': 1, _id: 1 } : { 'live.snapshot.publicationDate': sort === 'oldest' ? 1 : -1, _id: 1 } },
    { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }, { $project: { _id: 0, id: { $toString: '$_id' }, snapshot: '$live.snapshot', version: '$live.number' } }], count: [{ $count: 'total' }] } },
  ]
  const raw = publicFacet.parse(await prisma.journalPaper.aggregateRaw({ pipeline }))[0]
  return { data: raw?.data ?? [], meta: pagination(page, limit, raw?.count[0]?.total ?? 0) }
}

export async function journalStats(actor: JournalActor, filters: JournalFilters, aggregate: boolean) {
  const allStats = aggregate && (isEditorial(actor.role) || actor.role === 'ADMIN')
  requireJournal(!aggregate || allStats, 403, 'FORBIDDEN', 'Journal analytics require staff access')
  const where = allStats ? activePaper : privateFilter(actor, filters)
  const [total, published, piPending, editable, approved, rejected, requestedChanges, requestCount, deleted, legacy] = await Promise.all([
    prisma.journalPaper.count({ where }),
    prisma.journalPaper.count({ where: { AND: [where, { publicationState: 'PUBLISHED' }] } }),
    prisma.journalPaper.count({ where: { AND: [where, awaitingPi] } }),
    prisma.journalPaper.count({ where: { AND: [where, awaitingReview] } }),
    prisma.journalPaper.count({ where: { AND: [where, { currentEditorialReview: { is: { status: 'APPROVED' } } }] } }),
    prisma.journalPaper.count({ where: { AND: [where, { currentEditorialReview: { is: { status: 'REJECTED' } } }] } }),
    prisma.journalPaper.count({ where: { AND: [where, { currentEditorialReview: { is: { status: 'CHANGES_REQUESTED' } } }] } }),
    prisma.journalRequest.count({ where: { status: { in: ['PENDING', 'UNDER_REVIEW'] }, journal: { is: where } } }),
    actor.role === 'SUPERADMIN' && aggregate ? prisma.journalPaper.count({ where: { deletedAt: { isSet: true, not: null } } }) : 0,
    prisma.journalPaper.count({ where: { AND: [where, legacyPaper] } }),
  ])
  return { total, published, unpublished: total - published, piPending, editorialQueue: editable, approved, rejected, requestedChanges, requestCount, deleted, legacy }
}

export function journalCsvValue(value: string | number | null) {
  const text = String(value ?? '')
  const escaped = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + escaped.replace(/"/g, '""') + '"'
}

const periodRows = z.array(z.object({ period: z.string(), count: z.number() }))
export async function journalAnalytics(actor: JournalActor, months: number) {
  requireJournal(actor.role === 'ADMIN' || isEditorial(actor.role), 403, 'FORBIDDEN', 'Journal analytics require staff access')
  const now = new Date()
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1))
  const recent = { createdAt: { $gte: { $date: from.toISOString() }, $lte: { $date: now.toISOString() } } }
  function monthly(match: Prisma.InputJsonObject): Prisma.InputJsonObject[] {
    return [
      { $match: { ...match, ...recent } },
      { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m', timezone: 'UTC' } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, period: '$_id', count: 1 } },
    ]
  }

  const [created, activations, requestActivity, requests, individual] = await Promise.all([
    prisma.journalPaper.aggregateRaw({ pipeline: monthly({}) }),
    prisma.journalAuditEvent.aggregateRaw({ pipeline: monthly({ action: 'PUBLISHED' }) }),
    prisma.journalRequest.aggregateRaw({ pipeline: monthly({}) }),
    prisma.journalRequest.groupBy({ by: ['type', 'status'], where: { createdAt: { gte: from, lte: now } }, _count: { _all: true } }),
    actor.role === 'SUPERADMIN' ? contributionAnalytics(from, now) : null,
  ])
  const series = [created, activations, requestActivity].map(rows => new Map(periodRows.parse(rows).map(row => [row.period, row.count])))
  const timeline = Array.from({ length: months }, (_, offset) => {
    const period = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth() + offset)).toISOString().slice(0, 7)
    return { period, created: series[0].get(period) ?? 0, published: series[1].get(period) ?? 0, requests: series[2].get(period) ?? 0 }
  })
  return {
    from: from.toISOString(), through: now.toISOString(), timeline, individual,
    requests: requests.map(row => ({ type: row.type, status: row.status, count: row._count._all })),
  }
}

async function contributionAnalytics(from: Date, through: Date) {
  const [students, faculty, decisions] = await Promise.all([
    prisma.journalStudentAuthor.groupBy({
      by: ['userId', 'role'], where: { userId: { not: null }, ...activeAuthor, journal: { is: activePaper } },
      _count: { userId: true }, orderBy: { _count: { userId: 'desc' } }, take: 15,
    }),
    prisma.journalTeacherAuthor.groupBy({
      by: ['userId', 'role'], where: { userId: { not: null }, ...activeAuthor, journal: { is: activePaper } },
      _count: { userId: true }, orderBy: { _count: { userId: 'desc' } }, take: 15,
    }),
    prisma.journalEditorialReview.groupBy({
      by: ['reviewerId'], where: { reviewerId: { not: null }, decidedAt: { gte: from, lte: through } }, _count: { reviewerId: true },
      orderBy: { _count: { reviewerId: 'desc' } }, take: 15,
    }),
  ])
  const ids = [...new Set([...students.map(row => row.userId), ...faculty.map(row => row.userId), ...decisions.map(row => row.reviewerId)]
    .filter((id): id is string => !!id))]
  const people = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })
  const names = new Map(people.map(person => [person.id, person.name]))
  return {
    contributions: [...students.map(row => ({ ...row, group: 'Student' })), ...faculty.map(row => ({ ...row, group: 'Faculty' }))]
      .map(row => ({ name: names.get(row.userId ?? '') ?? 'Unknown account', group: row.group, role: row.role, count: row._count.userId })),
    editorial: decisions.map(row => ({ name: names.get(row.reviewerId ?? '') ?? 'Unknown account', count: row._count.reviewerId })),
  }
}
