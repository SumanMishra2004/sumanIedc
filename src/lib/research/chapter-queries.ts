import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import prisma from '@/lib/prisma'
import { publicSnapshot, type ChapterFilters, type requestListFilters } from '@/lib/validations/chapter-workflow'
import { isEditorial, chapterAccess, requireChapter, type ChapterActor } from './chapter-access'
import { activeAuthor, authorSnapshot, chapterSnapshot, paperInclude, readChapter, requestClarifications, type ChapterRecord } from './chapter-store'

const activePaper: Prisma.BookChapterWhereInput = { OR: [{ deletedAt: null }, { deletedAt: { isSet: false } }] }
const legacyPaper: Prisma.BookChapterWhereInput = {
  OR: [{ migrationState: { in: ['PENDING_BACKFILL', 'NEEDS_REMEDIATION'] } }, { createdById: { isSet: false }, submittedAt: { isSet: false } }],
}
const awaitingPi: Prisma.BookChapterWhereInput = { migrationState: { not: 'PENDING_BACKFILL' }, currentPiVerification: { is: { status: 'PENDING' } } }
const awaitingReview: Prisma.BookChapterWhereInput = {
  migrationState: { not: 'PENDING_BACKFILL' },
  currentPiVerification: { is: { status: 'ACCEPTED' } },
  currentEditorialReview: { is: { status: { in: ['PENDING', 'UNDER_REVIEW'] } } },
}
export function visibleChapterMappings(userId: string, role: string): Prisma.GrantInMappingWhereInput {
  const other = { publicationType: { not: 'BOOKCHAPTER' as const }, OR: [{ bookChapterId: null }, { bookChapterId: { isSet: false } }] }
  if (role === 'ADMIN') return other
  const staff = role === 'EDITOR' || role === 'SUPERADMIN'
  const member = { OR: [{ createdById: userId }, { studentAuthors: { some: { userId, ...activeAuthor } } },
    { facultyAuthors: { some: { userId, ...activeAuthor } } }] }
  return { OR: [other, { bookChapter: { is: { AND: staff ? [activePaper] : [activePaper, member] } } }] }
}

export async function canLinkChapterToGrant(userId: string, role: string, id: unknown) {
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/i.test(id) || role === 'ADMIN') return false
  return Boolean(await prisma.bookChapter.findFirst({ where: { id, AND: [activePaper,
    ...(role === 'SUPERADMIN' ? [] : [{ OR: [
      { studentAuthors: { some: { userId, ...activeAuthor } } },
      { facultyAuthors: { some: { userId, ...activeAuthor } } },
    ] }]),
  ] }, select: { id: true } }))
}

export const pagination = (page: number, limit: number, total: number) => ({
  page, limit, total, totalPages: Math.ceil(total / limit), hasNextPage: page * limit < total, hasPreviousPage: page > 1,
})
export type ChapterPagination = ReturnType<typeof pagination>

export function privateFilter(actor: ChapterActor, filters: ChapterFilters): Prisma.BookChapterWhereInput {
  const staff = isEditorial(actor.role)
  const ownMembership: Prisma.BookChapterWhereInput = { OR: [
    { studentAuthors: { some: { userId: actor.id, ...activeAuthor } } },
    { facultyAuthors: { some: { userId: actor.id, ...activeAuthor } } },
  ] }
  requireChapter(actor.role !== 'ADMIN', 403, 'FORBIDDEN', 'Admin access is limited to aggregate chapter statistics')
  requireChapter(staff || !['editorial', 'awaitingPi', 'legacy', 'all'].includes(filters.scope ?? ''), 403, 'FORBIDDEN', 'This chapter queue requires editorial access')
  requireChapter(filters.deleted === 'active' || actor.role === 'SUPERADMIN', 403, 'FORBIDDEN', 'Only Superadmin can access deleted chapters')
  const where: Prisma.BookChapterWhereInput[] = []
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
    { bookTitle: { contains: filters.query, mode: 'insensitive' } },
    { publisher: { contains: filters.query, mode: 'insensitive' } },
    { isbnIssn: { contains: filters.query, mode: 'insensitive' } },
  ] })
  if (filters.from || filters.to) where.push({ createdAt: {
    ...(filters.from ? { gte: new Date(filters.from) } : {}),
    ...(filters.to ? { lte: new Date(filters.to + 'T23:59:59.999Z') } : {}),
  } })
  return { AND: where }
}

function summary(row: ChapterRecord) {
  return {
    id: row.id, title: row.title, bookTitle: row.bookTitle ?? row.publisher ?? '',
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(),
    doi: row.doi, publisher: row.publisher, publicationDate: row.publicationDate?.toISOString() ?? null,
    authors: [...row.studentAuthors, ...row.facultyAuthors].map(author => ({ id: author.id, name: author.nameSnapshot })),
    publicationState: row.publicationState, migrationState: row.migrationState, submitted: Boolean(row.submittedAt),
    deleted: Boolean(row.deletedAt), piStatus: row.currentPiVerification?.status ?? null,
    editorialStatus: row.currentEditorialReview?.status ?? null, publishedVersionId: row.publishedVersionId,
    contentRevision: row.contentRevision, revision: row.writeRevision,
  }
}

function chapterOrder(filters: ChapterFilters): Prisma.BookChapterOrderByWithRelationInput[] {
  return [
    filters.sort === 'title' ? { title: 'asc' } : filters.sort === 'updated' ? { updatedAt: 'desc' } : { createdAt: filters.sort === 'oldest' ? 'asc' : 'desc' }, { id: 'asc' },
  ]
}

export async function listChapters(actor: ChapterActor, filters: ChapterFilters) {
  const where = privateFilter(actor, filters)
  const orderBy = chapterOrder(filters)
  const [items, total] = await Promise.all([
    prisma.bookChapter.findMany({ where, include: paperInclude, skip: (filters.page - 1) * filters.limit, take: filters.limit, orderBy }),
    prisma.bookChapter.count({ where }),
  ])
  return { data: items.map(summary), meta: pagination(filters.page, filters.limit, total) }
}

export function exportChapterRows(actor: ChapterActor, filters: ChapterFilters, all: boolean) {
  const where = privateFilter(actor, filters)
  const orderBy = chapterOrder(filters)
  return {
    async *[Symbol.asyncIterator]() {
      const take = all ? 100 : filters.limit
      let skip = all ? 0 : (filters.page - 1) * filters.limit
      for (;;) {
        const chapters = await prisma.bookChapter.findMany({ where, orderBy, skip, take, include: paperInclude })
        for (const chapter of chapters) yield summary(chapter)
        if (!all || chapters.length < take) break
        skip += take
      }
    },
  }
}

export async function authorizedChapter(actor: ChapterActor, id: string) {
  const paper = await readChapter(prisma, id)
  requireChapter(chapterAccess(actor, paper).view, 404, 'NOT_FOUND', 'Chapter not found')
  return paper
}

export async function chapterDetail(actor: ChapterActor, id: string) {
  const paper = await authorizedChapter(actor, id)
  const access = chapterAccess(actor, paper)
  const snapshot = chapterSnapshot(paper)
  const liveVersion = paper.publishedVersionId ? await prisma.chapterVersion.findFirst({
    where: { id: paper.publishedVersionId, bookChapterId: id }, select: { number: true, contentRevision: true },
  }) : null
  return {
    ...summary(paper), access, liveVersion,
    paper: {
      title: snapshot.title, abstract: snapshot.abstract, keywords: snapshot.keywords, doi: snapshot.doi,
      publicationDate: snapshot.publicationDate, paperLink: snapshot.paperLink, imageUrl: snapshot.imageUrl,
      documentUrl: snapshot.documentUrl,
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
export type ChapterSummary = ReturnType<typeof summary>
export type ChapterDetail = Awaited<ReturnType<typeof chapterDetail>>

const versionSelection = {
  id: true, number: true, source: true, reason: true, createdAt: true, contentRevision: true, sourceRequestId: true,
} satisfies Prisma.ChapterVersionSelect
const requestSelection = {
  id: true, bookChapterId: true, requesterId: true, type: true, upgradeTarget: true, description: true,
  reason: true, proposedChanges: true, status: true, reviewerId: true, decisionComment: true,
  createdAt: true, updatedAt: true, decidedAt: true, requester: { select: { name: true } }, chapter: { select: { title: true } },
} satisfies Prisma.ChapterRequestSelect
const historyResources = ['authors', 'versions', 'audit', 'requests', 'pi', 'editorial', 'publication'] as const
export const historyResource = z.enum(historyResources)

export async function chapterHistory(actor: ChapterActor, id: string, resource: z.infer<typeof historyResource>, page: number, limit: number) {
  const paper = await authorizedChapter(actor, id)
  const paging = { skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' as const }, { id: 'desc' as const }] }
  if (resource === 'authors') return { data: [...paper.studentAuthors, ...paper.facultyAuthors].slice(paging.skip, paging.skip + limit).map(authorSnapshot), meta: pagination(page, limit, paper.studentAuthors.length + paper.facultyAuthors.length) }
  const wrap = <T>(data: T, total: number) => ({ data, meta: pagination(page, limit, total) })
  const where = { bookChapterId: id }
  if (resource === 'versions') {
    const [data, total] = await Promise.all([prisma.chapterVersion.findMany({ where, ...paging, select: versionSelection }), prisma.chapterVersion.count({ where })])
    return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })), total)
  }
  if (resource === 'requests') {
    const criteria = { ...where, ...(isEditorial(actor.role) ? {} : { requesterId: actor.id }) }
    const [data, total] = await Promise.all([prisma.chapterRequest.findMany({ where: criteria, ...paging, select: requestSelection }), prisma.chapterRequest.count({ where: criteria })])
    return wrap(await serializeRequests(data), total)
  }
  if (resource === 'pi') {
    const [data, total] = await Promise.all([
      prisma.chapterPiVerification.findMany({ where, ...paging, select: { id: true, assignedPiId: true, status: true, decidedById: true, decisionComment: true, decidedAt: true, supersededAt: true, createdAt: true } }),
      prisma.chapterPiVerification.count({ where }),
    ])
    return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString(), supersededAt: row.supersededAt?.toISOString() })), total)
  }
  if (resource === 'editorial') {
    const [data, total] = await Promise.all([
      prisma.chapterEditorialReview.findMany({ where, ...paging, select: { id: true, status: true, contentRevision: true, reviewerId: true, decisionComment: true, decidedAt: true, createdAt: true } }),
      prisma.chapterEditorialReview.count({ where }),
    ])
    return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() })), total)
  }
  requireChapter(isEditorial(actor.role), 403, 'FORBIDDEN', 'Audit history requires editorial access')
  const criteria: Prisma.ChapterAuditEventWhereInput = resource === 'publication' ? { ...where, action: { in: ['PUBLISHED', 'UNPUBLISHED', 'SOFT_DELETED', 'RESTORED', 'LEGACY_MIGRATED'] } } : where
  const [data, total] = await Promise.all([
    prisma.chapterAuditEvent.findMany({ where: criteria, ...paging, select: { id: true, actorId: true, actorRole: true, action: true, versionId: true, targetId: true, comment: true, changes: true, createdAt: true } }),
    prisma.chapterAuditEvent.count({ where: criteria }),
  ])
  return wrap(data.map(row => ({ ...row, createdAt: row.createdAt.toISOString() })), total)
}

async function serializeRequests(rows: Prisma.ChapterRequestGetPayload<{ select: typeof requestSelection }>[]) {
  const clarifications = await requestClarifications(prisma, rows.map(row => row.id))
  return rows.map(row => ({
    ...row, clarification: clarifications.get(row.id) ?? null,
    createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString(), decidedAt: row.decidedAt?.toISOString() ?? null,
  }))
}

export async function requestsForActor(actor: ChapterActor, filters: z.infer<typeof requestListFilters>) {
  const { page, limit, query, queue, type, status } = filters
  const editorialQueue = queue === 'editorial'
  requireChapter(!editorialQueue || isEditorial(actor.role), 403, 'FORBIDDEN', 'The request queue is restricted to Editors')
  const access: Prisma.ChapterRequestWhereInput = editorialQueue ? { status: { in: ['PENDING', 'UNDER_REVIEW'] } } : { requesterId: actor.id }
  const where: Prisma.ChapterRequestWhereInput = {
    AND: [access, {
      chapter: { is: activePaper }, ...(type ? { type } : {}), ...(status ? { status } : {}),
      ...(query ? { OR: [
        { description: { contains: query, mode: 'insensitive' } },
        { chapter: { is: { title: { contains: query, mode: 'insensitive' } } } },
      ] } : {}),
    }],
  }
  const [items, total] = await Promise.all([
    prisma.chapterRequest.findMany({ where, select: requestSelection, skip: (page - 1) * limit, take: limit, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
    prisma.chapterRequest.count({ where }),
  ])
  return { data: await serializeRequests(items), meta: pagination(page, limit, total) }
}
export type ChapterRequestView = Awaited<ReturnType<typeof serializeRequests>>[number]

export async function requestDetails(actor: ChapterActor, id: string, requestId: string) {
  await authorizedChapter(actor, id)
  const request = await prisma.chapterRequest.findFirst({
    where: { id: requestId, bookChapterId: id, ...(isEditorial(actor.role) ? {} : { requesterId: actor.id }) }, select: requestSelection,
  })
  requireChapter(request, 404, 'NOT_FOUND', 'Request not found')
  return (await serializeRequests([request]))[0]
}

export async function versionDetail(actor: ChapterActor, id: string, versionId: string) {
  const paper = await authorizedChapter(actor, id)
  const version = await prisma.chapterVersion.findFirst({
    where: { id: versionId === 'current' ? paper.publishedVersionId ?? '000000000000000000000000' : versionId, bookChapterId: id },
    select: { ...versionSelection, snapshot: true, auditEvents: { where: { action: 'PUBLISHED' }, take: 1, orderBy: { createdAt: 'asc' }, select: { createdAt: true } } },
  })
  requireChapter(version, 404, 'NOT_FOUND', 'Version not found')
  const snapshot = isEditorial(actor.role) ? version.snapshot : publicSnapshot.parse(version.snapshot)
  return {
    id: version.id, number: version.number, source: version.source, createdAt: version.createdAt.toISOString(),
    publishedAt: version.auditEvents[0]?.createdAt.toISOString() ?? null, snapshot,
  }
}

const publicResult = z.object({ id: z.string(), snapshot: publicSnapshot, version: z.number() })
const publicFacet = z.array(z.object({ data: z.array(publicResult), count: z.array(z.object({ total: z.number() })) }))
export type PublicChapter = z.infer<typeof publicResult>

type PublicFilters = Pick<ChapterFilters, 'page' | 'limit' | 'query' | 'from' | 'to' | 'sort'>
export async function publicChapters(filters: PublicFilters, id?: string) {
  const { query, sort, page, limit, from, to } = filters
  const match: Prisma.InputJsonObject = {
    ...(query ? { $or: ['title', 'abstract', 'doi', 'venue.bookTitle', 'venue.publisher'].map(field => ({
      ['live.snapshot.' + field]: { $regex: query.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'), $options: 'i' },
    })) } : {}),
    ...(from || to ? { 'live.snapshot.publicationDate': { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {}),
  }
  const pipeline: Prisma.InputJsonObject[] = [
    { $match: { publicationState: 'PUBLISHED', deletedAt: null, publishedVersionId: { $type: 'objectId' }, ...(id ? { _id: { $oid: id } } : {}) } },
    { $lookup: { from: 'book_chapter_versions', localField: 'publishedVersionId', foreignField: '_id', as: 'live' } },
    { $unwind: '$live' },
    { $match: { $expr: { $eq: ['$_id', '$live.bookChapterId'] }, ...match } },
    { $sort: sort === 'title' ? { 'live.snapshot.title': 1, _id: 1 } : { 'live.snapshot.publicationDate': sort === 'oldest' ? 1 : -1, _id: 1 } },
    { $facet: { data: [{ $skip: (page - 1) * limit }, { $limit: limit }, { $project: { _id: 0, id: { $toString: '$_id' }, snapshot: '$live.snapshot', version: '$live.number' } }], count: [{ $count: 'total' }] } },
  ]
  const raw = publicFacet.parse(await prisma.bookChapter.aggregateRaw({ pipeline }))[0]
  return { data: raw?.data ?? [], meta: pagination(page, limit, raw?.count[0]?.total ?? 0) }
}

export async function publicProfileChapters(userId: string) {
  const rows = await prisma.bookChapter.aggregateRaw({ pipeline: [
    { $match: { publicationState: 'PUBLISHED', deletedAt: null, publishedVersionId: { $type: 'objectId' } } },
    { $lookup: { from: 'book_chapter_versions', localField: 'publishedVersionId', foreignField: '_id', as: 'live' } },
    { $unwind: '$live' },
    { $match: { $expr: { $eq: ['$_id', '$live.bookChapterId'] }, 'live.snapshot.authors.userId': userId } },
    { $sort: { created_at: -1 } },
    { $project: { _id: 0, id: { $toString: '$_id' }, snapshot: '$live.snapshot' } },
  ] })
  return z.array(z.object({ id: z.string(), snapshot: publicSnapshot })).parse(rows).map(({ id, snapshot }) => {
    const authors = (faculty: boolean) => snapshot.authors.filter(a => ['PI', 'CO_PI'].includes(a.role) === faculty)
      .map(a => ({ user: { name: a.name } }))
    return { id, title: snapshot.title, abstract: snapshot.abstract, keywords: snapshot.keywords, doi: snapshot.doi,
      publisher: snapshot.venue.publisher, isbnIssn: snapshot.venue.isbnIssn, imageUrl: snapshot.imageUrl,
      publicationDate: snapshot.publicationDate, bookChapterStatus: 'PUBLISHED', isPublic: true,
      studentAuthors: authors(false), facultyAuthors: authors(true) }
  })
}

export async function chapterStats(actor: ChapterActor, filters: ChapterFilters, aggregate: boolean) {
  const allStats = aggregate && (isEditorial(actor.role) || actor.role === 'ADMIN')
  requireChapter(!aggregate || allStats, 403, 'FORBIDDEN', 'Chapter analytics require staff access')
  const where = allStats ? activePaper : privateFilter(actor, filters)
  const [total, published, piPending, editable, approved, rejected, requestedChanges, requestCount, deleted, legacy] = await Promise.all([
    prisma.bookChapter.count({ where }),
    prisma.bookChapter.count({ where: { AND: [where, { publicationState: 'PUBLISHED' }] } }),
    prisma.bookChapter.count({ where: { AND: [where, awaitingPi] } }),
    prisma.bookChapter.count({ where: { AND: [where, awaitingReview] } }),
    prisma.bookChapter.count({ where: { AND: [where, { currentEditorialReview: { is: { status: 'APPROVED' } } }] } }),
    prisma.bookChapter.count({ where: { AND: [where, { currentEditorialReview: { is: { status: 'REJECTED' } } }] } }),
    prisma.bookChapter.count({ where: { AND: [where, { currentEditorialReview: { is: { status: 'CHANGES_REQUESTED' } } }] } }),
    prisma.chapterRequest.count({ where: { status: { in: ['PENDING', 'UNDER_REVIEW'] }, chapter: { is: where } } }),
    actor.role === 'SUPERADMIN' && aggregate ? prisma.bookChapter.count({ where: { deletedAt: { isSet: true, not: null } } }) : 0,
    prisma.bookChapter.count({ where: { AND: [where, legacyPaper] } }),
  ])
  return { total, published, unpublished: total - published, piPending, editorialQueue: editable, approved, rejected, requestedChanges, requestCount, deleted, legacy }
}

export function chapterCsvValue(value: string | number | null) {
  const text = String(value ?? '')
  const escaped = /^[\s\u0000-\u001f]*[=+\-@]|^[\t\r\n]/.test(text) ? "'" + text : text
  return '"' + escaped.replace(/"/g, '""') + '"'
}

const periodRows = z.array(z.object({ period: z.string(), count: z.number() }))
export async function chapterAnalytics(actor: ChapterActor, months: number) {
  requireChapter(actor.role === 'ADMIN' || isEditorial(actor.role), 403, 'FORBIDDEN', 'Chapter analytics require staff access')
  const now = new Date()
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months + 1))
  function monthly(match: Prisma.InputJsonObject, dateField = 'createdAt'): Prisma.InputJsonObject[] {
    const recent = { [dateField]: { $gte: { $date: from.toISOString() }, $lte: { $date: now.toISOString() } } }
    return [
      { $match: { ...match, ...recent } },
      { $group: { _id: { $dateToString: { date: '$' + dateField, format: '%Y-%m', timezone: 'UTC' } }, count: { $sum: 1 } } },
      { $sort: { _id: 1 } },
      { $project: { _id: 0, period: '$_id', count: 1 } },
    ]
  }

  const [created, activations, requestActivity, requests, individual] = await Promise.all([
    prisma.bookChapter.aggregateRaw({ pipeline: monthly({}, 'created_at') }),
    prisma.chapterAuditEvent.aggregateRaw({ pipeline: monthly({ action: 'PUBLISHED' }) }),
    prisma.chapterRequest.aggregateRaw({ pipeline: monthly({}) }),
    prisma.chapterRequest.groupBy({ by: ['type', 'status'], where: { createdAt: { gte: from, lte: now } }, _count: { _all: true } }),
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
    prisma.bookChapterStudentAuthor.groupBy({
      by: ['userId', 'role'], where: { userId: { not: null }, ...activeAuthor, bookChapter: { is: activePaper } },
      _count: { userId: true }, orderBy: { _count: { userId: 'desc' } }, take: 15,
    }),
    prisma.bookChapterTeacherAuthor.groupBy({
      by: ['userId', 'role'], where: { userId: { not: null }, ...activeAuthor, bookChapter: { is: activePaper } },
      _count: { userId: true }, orderBy: { _count: { userId: 'desc' } }, take: 15,
    }),
    prisma.chapterEditorialReview.groupBy({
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
