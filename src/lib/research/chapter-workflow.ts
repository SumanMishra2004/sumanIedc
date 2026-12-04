import { createHash } from 'node:crypto'
import type { ChapterAuditAction, ChapterVersionSource, Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { editSubmission, type EditInput, type RequestInput, type SubmissionInput, type requestDecision } from '@/lib/validations/chapter-workflow'
import { canInitiate, requireChapter, type ChapterActor } from './chapter-access'
import {
  acceptedPi, chapterSnapshot, paperData, readChapter, requestClarificationField, requestClarifications, saveTeam, startPi, startReview,
  teamFromRecord, validateTeam, writeChapter, type ChapterRecord, type Transaction,
} from './chapter-store'

type EventDetails = {
  targetId?: string
  versionId?: string
  comment?: string
  changes?: { field: string; beforeValue?: string; afterValue?: string }[]
}

async function audit(tx: Transaction, paperId: string, actor: ChapterActor, action: ChapterAuditAction, details: EventDetails = {}) {
  await tx.chapterAuditEvent.create({ data: {
    ...details, bookChapterId: paperId, actorId: actor.id, actorRole: actor.role, action, changes: details.changes ?? [],
  } })
}

function change(field: string, previous: unknown, next: unknown) {
  return { field, beforeValue: JSON.stringify(previous), afterValue: JSON.stringify(next) }
}

async function notify(ids: (string | null | undefined)[], actor: ChapterActor, id: string, message: string, requestId?: string) {
  const recipients = [...new Set(ids.filter((value): value is string => Boolean(value) && value !== actor.id))]
  if (recipients.length === 0) return
  try {
    await prisma.notification.createMany({ data: recipients.map(userId => ({
      userId, title: 'Chapter workflow', message, type: 'chapter', link: '/dashboard/book-chapters?paper=' + id + (requestId ? '&request=' + requestId : ''),
    })) })
  } catch (error) {
    console.error('Chapter notification failed after commit', id, error)
  }
}

const participants = (paper: ChapterRecord) => [paper.createdById, ...paper.studentAuthors.map(row => row.userId), ...paper.facultyAuthors.map(row => row.userId)]
const wasPublished = (paper: ChapterRecord) => Boolean(paper.firstPublishedAt || paper.bookChapterStatus === 'PUBLISHED' || paper.publicationState === 'PUBLISHED')
const statusProblem = (condition: unknown, message: string) => requireChapter(condition, 409, 'INVALID_STATUS_TRANSITION', message)
const editorialRequired = (permission: boolean) => requireChapter(permission, 403, 'FORBIDDEN', 'An Editor must perform this action')

async function version(tx: Transaction, paper: ChapterRecord, actor: ChapterActor, source: ChapterVersionSource, requestId?: string, reason?: string) {
  const last = await tx.chapterVersion.findFirst({ where: { bookChapterId: paper.id }, orderBy: { number: 'desc' }, select: { number: true } })
  const row = await tx.chapterVersion.create({ data: {
    bookChapterId: paper.id, contentRevision: paper.contentRevision, number: (last?.number ?? 0) + 1,
    snapshot: chapterSnapshot(paper), source, reason, createdById: actor.id, sourceRequestId: requestId,
    editorialReviewId: paper.currentEditorialReview?.status === 'APPROVED' ? paper.currentEditorialReview.id : null,
  } })
  await audit(tx, paper.id, actor, 'VERSION_CREATED', { versionId: row.id, targetId: requestId })
  return row
}

async function sendInvitations(bookChapterId: string, invitations: Awaited<ReturnType<typeof saveTeam>>) {
  for (const invitation of invitations) {
    try {
      const { sendFacultyVerificationEmail } = await import('@/lib/mail')
      const verifyUrl = new URL('/faculty-verification', process.env.AUTH_URL ?? process.env.NEXTAUTH_URL)
      verifyUrl.searchParams.set('token', invitation.verificationToken)
      await sendFacultyVerificationEmail({
        to: invitation.facultyEmail, facultyName: invitation.facultyName, verifyUrl: verifyUrl.toString(),
        studentName: 'The chapter team', researchType: 'BOOK_CHAPTER', researchId: bookChapterId,
        tokenExpiry: invitation.tokenExpiry,
      })
    } catch {
      console.error('Chapter faculty invitation delivery failed', invitation.id)
    }
  }
}

export async function createSubmission(actor: ChapterActor, input: SubmissionInput, retryKey?: string) {
  requireChapter(canInitiate(actor.role), 403, 'FORBIDDEN', 'This account cannot create a chapter')
  const digest = (text: string) => createHash('sha256').update(text).digest('hex')
  const creationId = retryKey && digest(actor.id + ':' + retryKey).slice(0, 24)
  const creationFingerprint = retryKey ? digest(JSON.stringify(input)) : undefined
  async function priorSubmission() {
    if (!creationId) return null
    const prior = await prisma.bookChapter.findUnique({ where: { id: creationId },
      select: { id: true, createdById: true, creationFingerprint: true } })
    if (prior) requireChapter(prior.createdById === actor.id && prior.creationFingerprint === creationFingerprint,
      409, 'IDEMPOTENCY_CONFLICT', 'This submission was saved with different content. Open the existing chapter.')
    return prior?.id
  }
  const existing = await priorSubmission()
  if (existing) return existing
  const result = await prisma.$transaction(async tx => {
    const team = await validateTeam(tx, input.team, input.submit)
    const grantIds = [...new Set(input.grantIds ?? [])]
    requireChapter(grantIds.length === (input.grantIds?.length ?? 0), 422, 'INVALID_GRANT', 'Grant links must be distinct')
    if (grantIds.length) {
      const grants = await tx.grantIn.count({ where: {
        id: { in: grantIds }, ...(actor.role === 'SUPERADMIN' ? {} : { OR: [
          { studentAuthors: { some: { userId: actor.id } } }, { facultyAuthors: { some: { userId: actor.id } } },
        ] }),
      } })
      requireChapter(grants === grantIds.length, 422, 'INVALID_GRANT', 'Select grants you are authorized to link')
    }
    const paper = await tx.bookChapter.create({ data: {
      id: creationId || undefined, creationFingerprint, ...paperData(input.paper), title: input.paper.title, ...input.venue, createdById: actor.id,
      migrationState: 'READY', deletedAt: null, publicationState: 'UNPUBLISHED', submittedAt: null,
    } })
    const invitations = await saveTeam(tx, paper.id, team, actor)
    if (grantIds.length) await tx.grantInMapping.createMany({ data: grantIds.map(grantInId => ({ grantInId, bookChapterId: paper.id, publicationType: 'BOOKCHAPTER' })) })
    await audit(tx, paper.id, actor, 'CREATED', { changes: [change('title', null, paper.title)] })
    const saved = await readChapter(tx, paper.id)
    if (!input.submit) return { id: paper.id, invitations, pi: null }
    const attempt = await startPi(tx, saved)
    await audit(tx, paper.id, actor, 'SUBMITTED', { targetId: attempt.id, changes: [change('submitted', false, true)] })
    return { id: paper.id, invitations, pi: attempt.assignedPiId }
  }, { maxWait: 5000, timeout: 15_000 }).catch(async (error: unknown) => {
    if (error && typeof error === 'object' && 'code' in error && ['P2002', 'P2034'].includes(String(error.code))) {
      const id = await priorSubmission()
      if (id) return { id, pi: null, invitations: [] }
    }
    throw error
  })
  await sendInvitations(result.id, result.invitations)
  await notify([result.pi], actor, result.id, 'A chapter has been assigned to you for PI verification.')
  return result.id
}

export async function submitChapter(actor: ChapterActor, id: string, revision: number) {
  const pi = await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    requireChapter(permission.submit, 403, 'FORBIDDEN', 'You cannot submit this revision')
    await validateTeam(tx, teamFromRecord(paper), true, paper)
    const changes = { changes: [change('submitted', Boolean(paper.submittedAt), true)] }
    if (paper.currentPiVerification?.status === 'ACCEPTED') {
      const review = await startReview(tx, paper)
      await audit(tx, id, actor, 'SUBMITTED', { ...changes, targetId: review.id })
      return null
    }
    const attempt = await startPi(tx, paper)
    await audit(tx, id, actor, 'SUBMITTED', { ...changes, targetId: attempt.id })
    return attempt.assignedPiId
  })
  await notify([pi], actor, id, 'A chapter has been assigned to you for PI verification.')
}

async function applyChanges(tx: Transaction, paper: ChapterRecord, input: Omit<EditInput, 'revision'>, actor: ChapterActor) {
  const changed = Object.keys(input.paper ?? {}).length || Object.keys(input.venue ?? {}).length || input.team
  requireChapter(changed, 422, 'VALIDATION_ERROR', 'Provide at least one chapter change')
  const team = input.team && await validateTeam(tx, input.team, Boolean(paper.submittedAt), paper)
  await tx.bookChapter.update({ where: { id: paper.id }, data: {
    ...(input.paper && paperData(input.paper)), ...input.venue, contentRevision: { increment: 1 },
  } })
  const invitations = team ? await saveTeam(tx, paper.id, team, actor, paper) : []
  const updated = await readChapter(tx, paper.id)
  let assignedPi: string | null = null
  const oldPi = paper.facultyAuthors.find(row => row.role === 'PI')
  const nextPi = updated.facultyAuthors.find(row => row.role === 'PI')
  if (updated.submittedAt && (oldPi?.id !== nextPi?.id || oldPi?.userId !== nextPi?.userId)) {
    assignedPi = (await startPi(tx, updated)).assignedPiId
  } else if (updated.submittedAt && updated.currentPiVerification?.status === 'ACCEPTED' &&
    (actor.role === 'EDITOR' || actor.role === 'SUPERADMIN' || !['CHANGES_REQUESTED', 'REJECTED'].includes(paper.currentEditorialReview?.status ?? ''))) {
    await startReview(tx, updated)
  }
  const previous = chapterSnapshot(paper)
  const next = chapterSnapshot(updated)
  const changes = Object.entries(next).flatMap(([field, value]) => {
    const before = previous[field as keyof typeof previous]
    return JSON.stringify(before) === JSON.stringify(value) ? [] : [change(field, before, value)]
  })
  await audit(tx, paper.id, actor, 'EDITED', { changes })
  if (team) await audit(tx, paper.id, actor, 'AUTHOR_REASSIGNED', { changes: [change('authors', previous.authors, next.authors)] })
  return { updated: await readChapter(tx, paper.id), assignedPi, invitations }
}

export async function editChapter(actor: ChapterActor, id: string, input: EditInput) {
  const result = await writeChapter(actor, id, input.revision, async (tx, paper, permission) => {
    requireChapter(permission.edit, 403, 'PUBLISHED_CONTENT_LOCKED', 'Use an author request or open an eligible draft revision')
    const { updated, assignedPi, invitations } = await applyChanges(tx, paper, input, actor)
    if (wasPublished(paper)) await version(tx, updated, actor, 'EDITOR_DIRECT_EDIT')
    return { assignedPi, invitations }
  })
  await sendInvitations(id, result.invitations)
  await notify([result.assignedPi], actor, id, 'You have been assigned as PI for a chapter.')
}

export async function decidePi(actor: ChapterActor, id: string, revision: number, decision: 'ACCEPTED' | 'REJECTED', comment?: string) {
  const recipients = await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    const attempt = paper.currentPiVerification
    requireChapter(permission.piDecision && attempt?.bookChapterId === id && !attempt.supersededAt, 403, 'FORBIDDEN', 'Only the current assigned PI can decide this verification')
    requireChapter(decision !== 'REJECTED' || comment, 422, 'VALIDATION_ERROR', 'A rejection reason is required')
    requireChapter(paper.facultyAuthors.some(row => row.id === attempt.piMembershipId && row.userId === actor.id && row.role === 'PI'),
      409, 'INVALID_PI', 'The PI assignment changed')
    await validateTeam(tx, teamFromRecord(paper), true, paper)
    await tx.chapterPiVerification.update({ where: { id: attempt.id }, data: { status: decision, decidedById: actor.id, decidedAt: new Date(), decisionComment: comment } })
    if (decision === 'ACCEPTED') await startReview(tx, await readChapter(tx, id))
    await audit(tx, id, actor, 'PI_VERIFICATION', { targetId: attempt.id, comment, changes: [change('status', 'PENDING', decision)] })
    return participants(paper)
  })
  await notify(recipients, actor, id, decision === 'ACCEPTED' ? 'The PI accepted chapter ownership.' : 'The PI rejected chapter ownership.')
}

export async function decideEditorial(actor: ChapterActor, id: string, revision: number, decision: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED', comment?: string) {
  const recipients = await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    editorialRequired(permission.editorial)
    const pi = await acceptedPi(tx, paper)
    const review = paper.currentEditorialReview
    requireChapter(review?.bookChapterId === id && review.piVerificationId === pi.id && review.contentRevision === paper.contentRevision &&
      !review.supersededAt && (review.status === 'PENDING' || (review.status === 'UNDER_REVIEW' && decision !== 'UNDER_REVIEW')),
    409, 'INVALID_STATUS_TRANSITION', 'This revision is not awaiting that editorial action')
    requireChapter((decision !== 'REJECTED' && decision !== 'CHANGES_REQUESTED') || comment, 422, 'VALIDATION_ERROR', 'An editorial reason is required')
    await validateTeam(tx, teamFromRecord(paper), true, paper)
    await tx.chapterEditorialReview.update({ where: { id: review.id }, data: {
      status: decision, reviewerId: actor.id, decidedAt: decision === 'UNDER_REVIEW' ? null : new Date(), decisionComment: comment,
    } })
    await audit(tx, id, actor, 'EDITORIAL_REVIEW', { targetId: review.id, comment, changes: [change('status', review.status, decision)] })
    return participants(paper)
  })
  await notify(recipients, actor, id, 'An editorial review decision is available for your chapter.')
}

async function publish(tx: Transaction, paper: ChapterRecord, actor: ChapterActor, requestId?: string, versionId?: string) {
  const attempt = await acceptedPi(tx, paper)
  const review = paper.currentEditorialReview
  requireChapter(review?.bookChapterId === paper.id && review.status === 'APPROVED' && !review.supersededAt &&
    review.contentRevision === paper.contentRevision && review.piVerificationId === attempt.id,
  409, 'EDITORIAL_APPROVAL_REQUIRED', 'The working revision requires editorial approval')
  await validateTeam(tx, teamFromRecord(paper), true, paper)
  if (versionId) {
    const prepared = await tx.chapterVersion.findFirst({ where: { id: versionId, bookChapterId: paper.id, contentRevision: paper.contentRevision } })
    requireChapter(prepared, 409, 'VERSION_CONFLICT', 'That version is stale or belongs to a different chapter')
  }
  const live = paper.publishedVersionId && await tx.chapterVersion.findFirst({
    where: { id: paper.publishedVersionId, bookChapterId: paper.id }, select: { contentRevision: true },
  })
  statusProblem(paper.publicationState !== 'PUBLISHED' || !live || live.contentRevision !== paper.contentRevision,
    'The current revision is already published')
  const source = requestId ? 'AUTHOR_REQUEST' : wasPublished(paper) ? 'REPUBLICATION' : 'INITIAL_PUBLICATION'
  const row = await version(tx, paper, actor, source, requestId)
  await tx.bookChapter.update({ where: { id: paper.id }, data: {
    publicationState: 'PUBLISHED', publishedVersionId: row.id, isPublic: true, bookChapterStatus: 'PUBLISHED',
    firstPublishedAt: wasPublished(paper) ? paper.firstPublishedAt : new Date(),
  } })
  await audit(tx, paper.id, actor, 'PUBLISHED', { versionId: row.id, targetId: requestId,
    changes: [change('publishedVersionId', paper.publishedVersionId, row.id)] })
}

async function unpublish(tx: Transaction, paper: ChapterRecord, actor: ChapterActor, requestId?: string) {
  statusProblem(paper.publicationState === 'PUBLISHED', 'This chapter is already unpublished')
  await tx.bookChapter.update({ where: { id: paper.id }, data: { publicationState: 'UNPUBLISHED', publishedVersionId: null, isPublic: false } })
  await audit(tx, paper.id, actor, 'UNPUBLISHED', { versionId: paper.publishedVersionId ?? undefined, targetId: requestId,
    changes: [change('publicationState', 'PUBLISHED', 'UNPUBLISHED')] })
}

export async function publicationAction(actor: ChapterActor, id: string, revision: number, action: 'publish' | 'unpublish' | 'prepare', versionId?: string) {
  const recipients = await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    editorialRequired(permission.editorial)
    if (action === 'publish') await publish(tx, paper, actor, undefined, versionId)
    else if (action === 'unpublish') await unpublish(tx, paper, actor)
    else {
      await acceptedPi(tx, paper)
      await version(tx, paper, actor, 'EDITOR_DIRECT_EDIT', undefined, 'Prepared for publication')
    }
    return participants(paper)
  })
  if (action !== 'prepare') await notify(recipients, actor, id, action === 'publish' ? 'A chapter revision was published.' : 'A chapter was unpublished.')
}

export async function makeRequest(actor: ChapterActor, id: string, input: RequestInput) {
  const row = await writeChapter(actor, id, input.revision, async (tx, paper, permission) => {
    requireChapter(permission.request, 403, 'FORBIDDEN', 'Only an active author can submit a request')
    statusProblem(Boolean(paper.submittedAt) || paper.publicationState === 'PUBLISHED', 'Submit the chapter before making a request')
    statusProblem(input.type !== 'PUBLISH' || paper.publicationState === 'UNPUBLISHED', 'The chapter is already public')
    statusProblem(input.type !== 'UNPUBLISH' || paper.publicationState === 'PUBLISHED', 'The chapter is already private')
    const existing = await tx.chapterRequest.findFirst({ where: {
      bookChapterId: id, type: input.type, ...(input.upgradeTarget && input.upgradeTarget !== 'PAPER_AND_METADATA'
        ? { upgradeTarget: { in: [input.upgradeTarget, 'PAPER_AND_METADATA'] } } : {}),
      status: { in: ['PENDING', 'UNDER_REVIEW'] },
    }, select: { id: true } })
    requireChapter(!existing, 409, 'REQUEST_ALREADY_EXISTS', 'An active request of this type already exists')
    const request = await tx.chapterRequest.create({ data: {
      bookChapterId: id, requesterId: actor.id, type: input.type, upgradeTarget: input.upgradeTarget,
      reason: input.reason, description: input.description, proposedChanges: input.proposedChanges,
      baseContentRevision: paper.contentRevision, basePublishedVersionId: paper.publishedVersionId,
    } })
    await audit(tx, id, actor, 'REQUEST_CHANGED', { targetId: request.id, changes: [change('status', null, 'PENDING')] })
    return request
  })
  return row.id
}

export async function processRequest(actor: ChapterActor, id: string, requestId: string, revision: number, action: import('zod').infer<typeof requestDecision>['action'], comment?: string) {
  const recipients = await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    requireChapter(!paper.deletedAt, 409, 'INVALID_STATUS_TRANSITION', 'Restore this chapter before processing requests')
    const request = await tx.chapterRequest.findFirst({ where: { id: requestId, bookChapterId: id } })
    requireChapter(request, 404, 'NOT_FOUND', 'Request not found')
    if (action === 'respond') {
      requireChapter(permission.request && request.requesterId === actor.id, 403, 'FORBIDDEN', 'Only the original requester can answer this clarification')
      requireChapter(comment, 422, 'VALIDATION_ERROR', 'Provide a clarification reply')
      const clarification = (await requestClarifications(tx, [requestId])).get(requestId)
      statusProblem(request.status === 'UNDER_REVIEW' && clarification?.question && !clarification.reply, 'This request is not awaiting a clarification reply')
      await tx.chapterRequest.update({ where: { id: request.id }, data: { updatedAt: new Date() } })
      await audit(tx, id, actor, 'REQUEST_CHANGED', { targetId: request.id, comment, changes: [change(requestClarificationField, 'REQUESTED', 'ANSWERED')] })
      return [request.reviewerId]
    }
    if (action === 'cancel') {
      requireChapter(request.requesterId === actor.id, 403, 'FORBIDDEN', 'Only the requester can cancel this request')
      statusProblem(request.status === 'PENDING', 'Only a pending request can be cancelled')
    } else {
      editorialRequired(permission.editorial)
      statusProblem(request.status === 'PENDING' || request.status === 'UNDER_REVIEW', 'This request was already decided')
      statusProblem(action !== 'review' || request.status === 'PENDING', 'This request is already under review')
    }
    requireChapter((action !== 'reject' && action !== 'clarify') || comment, 422, 'VALIDATION_ERROR', 'Provide a decision comment')
    let assignment: string | null = null
    if (action === 'approve') {
      const clarification = (await requestClarifications(tx, [requestId])).get(requestId)
      statusProblem(!clarification?.question || clarification.reply, 'The requester still needs to answer the clarification')
      requireChapter(participants(paper).slice(1).includes(request.requesterId), 409, 'INVALID_STATUS_TRANSITION', 'The requester is no longer an active author')
      requireChapter(request.baseContentRevision === paper.contentRevision && request.basePublishedVersionId === paper.publishedVersionId,
        409, 'VERSION_CONFLICT', 'The chapter changed since this request was filed')
      if (request.type === 'PUBLISH') await publish(tx, paper, actor, request.id)
      else if (request.type === 'UNPUBLISH') await unpublish(tx, paper, actor, request.id)
      else {
        const parsed = editSubmission.safeParse({
          ...(request.proposedChanges && typeof request.proposedChanges === 'object' && !Array.isArray(request.proposedChanges) ? request.proposedChanges : {}),
          revision,
        })
        requireChapter(parsed.success && !parsed.data.team, 422, 'VALIDATION_ERROR', 'Invalid stored request changes')
        const { updated, assignedPi } = await applyChanges(tx, paper, parsed.data, actor)
        assignment = assignedPi
        await version(tx, updated, actor, request.upgradeTarget === 'BOOK_METADATA' || request.upgradeTarget === 'PAPER_AND_METADATA' ? 'METADATA_UPGRADE' : 'AUTHOR_REQUEST', request.id, comment)
      }
    }
    const status = { review: 'UNDER_REVIEW', clarify: 'UNDER_REVIEW', approve: 'APPROVED', reject: 'REJECTED', cancel: 'CANCELLED' } as const
    await tx.chapterRequest.update({ where: { id: request.id }, data: {
      status: status[action], decisionComment: comment, reviewerId: action === 'cancel' ? null : actor.id,
      decidedAt: action === 'review' || action === 'clarify' ? null : new Date(),
    } })
    const changes = [change('status', request.status, status[action])]
    if (action === 'clarify') changes.push(change(requestClarificationField, null, 'REQUESTED'))
    await audit(tx, id, actor, 'REQUEST_CHANGED', { targetId: request.id, comment, changes })
    return [request.requesterId, assignment]
  })
  await notify(recipients, actor, id, action === 'respond' ? 'The author replied to a chapter clarification.' : 'Your chapter request was updated.', requestId)
}

export async function linkAuthor(actor: ChapterActor, id: string, revision: number, group: 'student' | 'faculty', membershipId: string, userId: string) {
  await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    editorialRequired(permission.editorial)
    const member = (group === 'student' ? paper.studentAuthors : paper.facultyAuthors).find(row => row.id === membershipId)
    requireChapter(member, 404, 'NOT_FOUND', 'Author membership not found')
    const account = await tx.user.findUnique({ where: { id: userId }, select: { role: true, email: true, emailVerified: true } })
    requireChapter(!member.userId, 409, 'INVALID_ACCOUNT_LINK', 'This author already has a linked account')
    requireChapter(member.role !== 'PI' && member.role !== 'TEAM_LEAD', 409, 'INVALID_ACCOUNT_LINK', 'Use a role reassignment for the PI or Team Lead')
    requireChapter(account?.role === (group === 'student' ? 'STUDENT' : 'FACULTY') &&
      account.emailVerified && member.normalizedEmail && account.email?.toLowerCase() === member.normalizedEmail,
    422, 'INVALID_ACCOUNT_LINK', 'The account must have the correct role and a verified email matching the author snapshot')
    requireChapter(![...paper.studentAuthors, ...paper.facultyAuthors].some(row => row.userId === userId),
      409, 'DUPLICATE_AUTHOR', 'This account is already linked to a chapter member')
    const data = { userId, linkState: 'LINKED' as const }
    if (group === 'student') await tx.bookChapterStudentAuthor.update({ where: { id: membershipId }, data })
    else await tx.bookChapterTeacherAuthor.update({ where: { id: membershipId }, data })
    await audit(tx, id, actor, 'AUTHOR_LINKED', { targetId: membershipId, changes: [change('userId', member.userId, userId)] })
  })
  await notify([userId], actor, id, 'Your account was linked to a chapter author record.')
}

export async function changeDeletion(actor: ChapterActor, id: string, revision: number, reason: string, restore: boolean) {
  requireChapter(actor.role === 'SUPERADMIN', 403, 'SUPERADMIN_REQUIRED', 'Only Superadmin can delete or restore chapters')
  await writeChapter(actor, id, revision, async (tx, paper, permission) => {
    statusProblem(restore ? permission.restore : permission.delete, restore ? 'This chapter is already active' : 'This chapter is already deleted')
    await recordDeletion(tx, paper, actor, reason, restore)
  })
}

async function recordDeletion(tx: Transaction, paper: ChapterRecord, actor: ChapterActor, reason: string, restore: boolean) {
  const id = paper.id
  const data: Prisma.BookChapterUncheckedUpdateInput = {
    deletedAt: restore ? null : new Date(), deletedById: restore ? null : actor.id, deletionReason: restore ? null : reason,
    publicationState: 'UNPUBLISHED', isPublic: false, publishedVersionId: null,
  }
  await tx.bookChapter.update({ where: { id }, data })
  await audit(tx, id, actor, restore ? 'RESTORED' : 'SOFT_DELETED', {
    versionId: paper.publishedVersionId ?? undefined, comment: reason,
    changes: [change('deleted', Boolean(paper.deletedAt), !restore), change('publicationState', paper.publicationState, 'UNPUBLISHED')],
  })
}

export async function deleteChapters(actor: ChapterActor, records: { id: string; revision: number }[], reason: string) {
  requireChapter(actor.role === 'SUPERADMIN', 403, 'SUPERADMIN_REQUIRED', 'Only Superadmin can delete chapters')
  requireChapter(new Set(records.map(row => row.id)).size === records.length, 422, 'VALIDATION_ERROR', 'Duplicate chapter IDs')
  await prisma.$transaction(async tx => {
    for (const { id, revision } of records) {
      const paper = await readChapter(tx, id)
      statusProblem(!paper.deletedAt && paper.migrationState !== 'PENDING_BACKFILL', 'A chapter is deleted or awaits migration')
      const lock = await tx.bookChapter.updateMany({ where: { id, writeRevision: revision }, data: { writeRevision: { increment: 1 } } })
      requireChapter(lock.count === 1, 409, 'CONCURRENT_MODIFICATION', 'Refresh the selected records before retrying')
      await recordDeletion(tx, paper, actor, reason, false)
    }
  }, { maxWait: 5000, timeout: 15000 })
}
