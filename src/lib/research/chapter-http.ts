import { NextResponse, type NextRequest } from 'next/server'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import {
  decisionInput, editSubmission, emailAddress, chapterFilters, linkInput, objectId,
  reasonInput, requestDecision, requestInput, requestListFilters, revisionInput, submission,
} from '@/lib/validations/chapter-workflow'
import { canInitiate, isEditorial, ChapterError, requireChapter } from './chapter-access'
import {
  exportChapterRows, historyResource, chapterAnalytics, chapterCsvValue, chapterDetail, chapterHistory, chapterStats, listChapters,
  publicChapters, requestDetails, requestsForActor, versionDetail,
} from './chapter-queries'
import {
  deleteChapters, changeDeletion, createSubmission, decideEditorial, decidePi, editChapter, linkAuthor, makeRequest,
  processRequest, publicationAction, submitChapter,
} from './chapter-workflow'

type Params<T extends Record<string, string>> = { params: Promise<T> }
const noCache = { 'Cache-Control': 'no-store' }
const respond = <T>(data: T, message = 'Chapter data retrieved', meta: unknown = null, status = 200) =>
  NextResponse.json({ success: true, message, data, meta }, { status, headers: noCache })

function failure(error: unknown) {
  const transactionConflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034'
  const uniqueConflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
  if (transactionConflict || uniqueConflict) {
    error = new ChapterError(409, 'CONCURRENT_MODIFICATION', 'The write conflicted with another operation. Refresh and try again.')
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2031') {
    error = new ChapterError(503, 'TRANSACTIONS_UNAVAILABLE', 'Chapter writes require a MongoDB replica set or sharded cluster')
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2028') {
    error = new ChapterError(503, 'TRANSACTION_TIMEOUT', 'The chapter transaction timed out. Refresh to check its state before retrying.')
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json({ success: false, message: 'Validation failed', data: null,
      error: { code: 'VALIDATION_ERROR', details: error.issues.map(issue => ({ field: issue.path.join('.'), message: issue.message })) },
    }, { status: 422, headers: noCache })
  }
  if (!(error instanceof ChapterError)) {
    console.error('Chapter API error', error)
    error = new ChapterError(500, 'INTERNAL_SERVER_ERROR', 'The chapter operation could not be completed')
  }
  const problem = error as ChapterError
  return NextResponse.json(
    { success: false, message: problem.message, data: null, error: { code: problem.code, details: null } },
    { status: problem.status, headers: noCache },
  )
}

export async function chapterRoute(action: () => Promise<NextResponse>) {
  try { return await action() } catch (error) { return failure(error) }
}

export async function chapterActor(allowAggregate = false) {
  const session = await auth()
  requireChapter(session?.user?.id && objectId.safeParse(session.user.id).success, 401, 'UNAUTHENTICATED', 'Sign in to manage chapters')
  const user = await prisma.user.findUnique({ where: { id: session.user.id }, select: { id: true, role: true } })
  requireChapter(user, 401, 'UNAUTHENTICATED', 'Sign in to manage chapters')
  requireChapter(user.role !== 'ADMIN' || allowAggregate, 403, 'FORBIDDEN', 'Admin access is limited to aggregate chapter statistics')
  return user
}

const rateWindows = new Map<string, { count: number; until: number }>()
function rateLimit(key: string, max: number) {
  const now = Date.now()
  if (rateWindows.size > 2000) for (const [name, record] of rateWindows) if (record.until <= now) rateWindows.delete(name)
  const existing = rateWindows.get(key)
  if (!existing || existing.until <= now) {
    requireChapter(rateWindows.size < 5000 || existing, 429, 'RATE_LIMITED', 'Try again in a minute')
    rateWindows.set(key, { count: 1, until: now + 60_000 })
  } else {
    requireChapter(existing.count < max, 429, 'RATE_LIMITED', 'Too many chapter requests. Try again in a minute.')
    existing.count++
  }
}

async function readBody<T>(request: NextRequest, schema: z.ZodType<T>, actorId: string) {
  const origin = request.headers.get('origin')
  const configured = process.env.AUTH_URL ?? process.env.NEXTAUTH_URL
  const configuredOrigin = configured && URL.canParse(configured) ? new URL(configured).origin : undefined
  requireChapter(request.headers.get('sec-fetch-site') !== 'cross-site' &&
    (!origin || origin === request.nextUrl.origin || origin === configuredOrigin), 403, 'FORBIDDEN', 'Cross-origin chapter writes are not allowed')
  rateLimit('write:' + actorId, 45)
  requireChapter(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json',
    400, 'INVALID_CONTENT_TYPE', 'Send application/json')
  const bytes = 160 * 1024
  requireChapter(Number(request.headers.get('content-length') ?? 0) <= bytes, 413, 'PAYLOAD_TOO_LARGE', 'Chapter payload exceeds the size limit')
  const input = request.body?.getReader()
  requireChapter(input, 400, 'MALFORMED_JSON', 'Provide a JSON body')
  const decoder = new TextDecoder()
  let value = ''
  let size = 0
  for (;;) {
    const chunk = await input.read()
    if (chunk.done) break
    size += chunk.value.byteLength
    if (size > bytes) {
      await input.cancel()
      throw new ChapterError(413, 'PAYLOAD_TOO_LARGE', 'Chapter payload exceeds the size limit')
    }
    value += decoder.decode(chunk.value, { stream: true })
  }
  let parsed: unknown
  try { parsed = JSON.parse(value + decoder.decode()) }
  catch { throw new ChapterError(400, 'MALFORMED_JSON', 'Provide valid JSON') }
  return schema.parse(parsed)
}

const query = (request: NextRequest) => Object.fromEntries(request.nextUrl.searchParams)
const idFrom = async (context: Params<{ id: string }>) => objectId.parse((await context.params).id)
const pagingInput = z.strictObject({ page: z.coerce.number().int().min(1).max(100000).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) })
const publicFilters = z.strictObject({ ...pagingInput.shape,
  query: z.string().trim().max(150).optional(), from: z.iso.date().optional(), to: z.iso.date().optional(),
  sort: z.enum(['newest', 'oldest', 'title']).default('newest'),
}).refine(input => !input.from || !input.to || input.from <= input.to, 'Date range is out of order')
const requiredComment = decisionInput.extend({ comment: z.string().trim().min(1).max(2000) })

export const listRoute = (staff = false) => (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor()
  if (staff) requireChapter(isEditorial(actor.role), 403, 'FORBIDDEN', 'Chapter records require editorial access')
  const result = await listChapters(actor, chapterFilters.parse(query(request)))
  return respond(result.data, undefined, result.meta)
})

export const createRoute = (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor()
  const input = await readBody(request, submission, actor.id)
  const retryKey = z.uuid().optional().parse(request.headers.get('idempotency-key') ?? undefined)
  const id = await createSubmission(actor, input, retryKey)
  return respond(await chapterDetail(actor, id), input.submit ? 'Chapter submitted' : 'Draft saved', null, 201)
})

export const detailRoute = (staff = false) => (_request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  if (staff) requireChapter(isEditorial(actor.role), 403, 'FORBIDDEN', 'Chapter records require editorial access')
  return respond(await chapterDetail(actor, await idFrom(context)))
})

export const editRoute = (staff = false) => (request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  if (staff) requireChapter(isEditorial(actor.role), 403, 'FORBIDDEN', 'Chapter records require editorial access')
  const id = await idFrom(context)
  await editChapter(actor, id, await readBody(request, editSubmission, actor.id))
  return respond(await chapterDetail(actor, id), 'Chapter updated')
})

const bulkDeletion = z.strictObject({
  records: z.array(revisionInput.extend({ id: objectId })).min(1).max(25),
  reason: reasonInput.shape.reason,
})
export const bulkDeleteRoute = (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor()
  const { records, reason } = await readBody(request, bulkDeletion, actor.id)
  await deleteChapters(actor, records, reason)
  return respond({ count: records.length }, 'Selected chapters deleted')
})

export const deleteRoute = (request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const id = await idFrom(context)
  const body = await readBody(request, reasonInput, actor.id)
  await changeDeletion(actor, id, body.revision, body.reason, false)
  return respond(await chapterDetail(actor, id), 'Chapter deleted')
})

const publishInput = revisionInput.extend({ versionId: objectId.optional() })
const actionInput = z.discriminatedUnion('action', [
  revisionInput.extend({ action: z.literal('submit') }),
  decisionInput.extend({ action: z.literal('pi-accept') }),
  requiredComment.extend({ action: z.literal('pi-reject') }),
  decisionInput.extend({ action: z.literal('editorial-review') }),
  decisionInput.extend({ action: z.literal('editorial-approve') }),
  requiredComment.extend({ action: z.literal('editorial-reject') }),
  requiredComment.extend({ action: z.literal('editorial-changes') }),
  publishInput.extend({ action: z.literal('publish') }),
  revisionInput.extend({ action: z.literal('unpublish') }),
  revisionInput.extend({ action: z.literal('prepare') }),
  linkInput.extend({ action: z.literal('link') }),
  reasonInput.extend({ action: z.literal('restore') }),
])

type WorkflowAction = z.infer<typeof actionInput>
async function performAction(actor: Awaited<ReturnType<typeof chapterActor>>, id: string, input: WorkflowAction) {
  switch (input.action) {
    case 'submit': return submitChapter(actor, id, input.revision)
    case 'pi-accept': return decidePi(actor, id, input.revision, 'ACCEPTED', input.comment)
    case 'pi-reject': return decidePi(actor, id, input.revision, 'REJECTED', input.comment)
    case 'editorial-review': return decideEditorial(actor, id, input.revision, 'UNDER_REVIEW', input.comment)
    case 'editorial-approve': return decideEditorial(actor, id, input.revision, 'APPROVED', input.comment)
    case 'editorial-reject': return decideEditorial(actor, id, input.revision, 'REJECTED', input.comment)
    case 'editorial-changes': return decideEditorial(actor, id, input.revision, 'CHANGES_REQUESTED', input.comment)
    case 'publish': return publicationAction(actor, id, input.revision, 'publish', input.versionId)
    case 'unpublish': return publicationAction(actor, id, input.revision, 'unpublish')
    case 'prepare': return publicationAction(actor, id, input.revision, 'prepare')
    case 'link': return linkAuthor(actor, id, input.revision, input.group, input.membershipId, input.userId)
    case 'restore': return changeDeletion(actor, id, input.revision, input.reason, true)
  }
}

export const workflowRoute = (request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const id = await idFrom(context)
  const input = await readBody(request, actionInput, actor.id)
  await performAction(actor, id, input)
  return respond(await chapterDetail(actor, id), 'Chapter workflow updated')
})

export const aliasAction = (action: WorkflowAction['action']) => (request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const id = await idFrom(context)
  const input = await readBody(request, z.object({}).passthrough(), actor.id)
  await performAction(actor, id, actionInput.parse({ ...input, action }))
  return respond(await chapterDetail(actor, id), 'Chapter workflow updated')
})

export const historyRoute = (request: NextRequest, context: Params<{ id: string; resource: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const { id, resource } = await context.params
  const { page, limit } = pagingInput.parse(query(request))
  const result = await chapterHistory(actor, objectId.parse(id), historyResource.parse(resource), page, limit)
  return respond(result.data, undefined, result.meta)
})

export const versionRoute = (request: NextRequest, context: Params<{ id: string; versionId: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const { id, versionId } = await context.params
  const validId = objectId.parse(id)
  const { compare } = z.strictObject({ compare: objectId.optional() }).parse(query(request))
  const version = await versionDetail(actor, validId, versionId === 'current' ? versionId : objectId.parse(versionId))
  if (!compare) return respond(version)
  const other = await versionDetail(actor, validId, compare)
  return respond({ version, other })
})

export const newRequestRoute = (request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const id = await idFrom(context)
  const requestId = await makeRequest(actor, id, await readBody(request, requestInput, actor.id))
  return respond(await requestDetails(actor, id, requestId), 'Chapter request submitted', null, 201)
})

export const getRequestsRoute = (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor()
  const result = await requestsForActor(actor, requestListFilters.parse(query(request)))
  return respond(result.data, undefined, result.meta)
})

export const requestDetailRoute = (_request: NextRequest, context: Params<{ id: string; requestId: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const { id, requestId } = await context.params
  return respond(await requestDetails(actor, objectId.parse(id), objectId.parse(requestId)))
})

export const processRequestRoute = (request: NextRequest, context: Params<{ id: string; requestId: string }>) => chapterRoute(async () => {
  const actor = await chapterActor()
  const { id, requestId } = await context.params
  const input = await readBody(request, requestDecision, actor.id)
  await processRequest(actor, objectId.parse(id), objectId.parse(requestId), input.revision, input.action, input.comment)
  return respond(await requestDetails(actor, id, requestId), 'Chapter request updated')
})

export const accountsRoute = (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor()
  requireChapter(isEditorial(actor.role) || canInitiate(actor.role), 403, 'FORBIDDEN', 'This account cannot look up chapter authors')
  rateLimit('accounts:' + actor.id, 15)
  const accountRole = z.enum(['STUDENT', 'FACULTY'])
  const input = z.union([
    z.strictObject({ email: emailAddress, role: accountRole }),
    z.strictObject({ search: z.string().trim().min(3).max(100), role: accountRole }),
  ]).parse(query(request))
  if ('search' in input) {
    const accounts = await prisma.user.findMany({
      where: {
        role: input.role, emailVerified: { isSet: true, not: null },
        OR: [
          { name: { contains: input.search, mode: 'insensitive' } },
          { email: { contains: input.search, mode: 'insensitive' } },
        ],
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: 15,
      select: { id: true, name: true, email: true },
    })
    return respond(accounts.map(account => ({ ...account, name: account.name ?? account.email ?? 'Unnamed account', email: account.email ?? '' })))
  }
  const user = await prisma.user.findFirst({
    where: { role: input.role, email: { equals: input.email, mode: 'insensitive' }, emailVerified: { not: null } },
    select: { id: true, name: true, role: true },
  })
  return respond(user ? [{ ...user, email: input.email }] : [])
})

export const statsRoute = (aggregate = false) => (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor(aggregate)
  return respond(await chapterStats(actor, chapterFilters.parse(query(request)), aggregate))
})

const analyticsInput = z.strictObject({ months: z.enum(['3', '6', '12']).default('12') })
export const analyticsRoute = (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor(true)
  const { months } = analyticsInput.parse(query(request))
  return respond(await chapterAnalytics(actor, Number(months)))
})

export const exportRoute = (request: NextRequest) => chapterRoute(async () => {
  const actor = await chapterActor()
  const { mode, ...parameters } = query(request)
  const all = z.enum(['page', 'all']).default('page').parse(mode) === 'all'
  const filters = chapterFilters.parse(parameters)
  const rows = exportChapterRows(actor, filters, all)[Symbol.asyncIterator]()
  let next = await rows.next()
  const encoder = new TextEncoder()
  const line = (values: (string | null)[]) => encoder.encode(values.map(chapterCsvValue).join(',') + '\r\n')
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(line(['ID', 'Chapter title', 'Book title', 'Authors', 'PI status', 'Editorial status', 'Publication state', 'Created']))
    },
    async pull(controller) {
      if (next.done) return controller.close()
      const row = next.value
      controller.enqueue(line([row.id, row.title, row.bookTitle, row.authors.map(author => author.name).filter(Boolean).join('; '), row.piStatus, row.editorialStatus, row.publicationState, row.createdAt]))
      next = await rows.next()
    },
    async cancel() { await rows.return?.() },
  })
  return new NextResponse(stream, {
    headers: { ...noCache, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="chapters.csv"' },
  })
})

export const publicListRoute = (request: NextRequest) => chapterRoute(async () => {
  const result = await publicChapters(publicFilters.parse(query(request)))
  return respond(result.data, undefined, result.meta)
})

export const publicDetailRoute = (_request: NextRequest, context: Params<{ id: string }>) => chapterRoute(async () => {
  const result = await publicChapters({ page: 1, limit: 1, sort: 'newest' }, await idFrom(context))
  requireChapter(result.data[0], 404, 'NOT_FOUND', 'Publication not found')
  return respond(result.data[0])
})
