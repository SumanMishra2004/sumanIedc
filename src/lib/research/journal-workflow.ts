import type { JournalAuditAction, JournalVersionSource, Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import { editSubmission, type EditInput, type RequestInput, type SubmissionInput, type requestDecision } from '@/lib/validations/journal-workflow'
import { canInitiate, requireJournal, type JournalActor } from './journal-access'
import {
  acceptedPi, dateValue, journalSnapshot, paperData, readJournal, requestClarificationField, requestClarifications, saveTeam, startPi, startReview,
  teamFromRecord, validateTeam, venueSnapshot, writeJournal, type JournalRecord, type Transaction,
} from './journal-store'

type EventDetails = {
  targetId?: string
  versionId?: string
  comment?: string
  changes?: { field: string; beforeValue?: string; afterValue?: string }[]
}

async function audit(tx: Transaction, paperId: string, actor: JournalActor, action: JournalAuditAction, details: EventDetails = {}) {
  await tx.journalAuditEvent.create({ data: {
    ...details, journalId: paperId, actorId: actor.id, actorRole: actor.role, action, changes: details.changes ?? [],
  } })
}

function change(field: string, previous: unknown, next: unknown) {
  return { field, beforeValue: JSON.stringify(previous), afterValue: JSON.stringify(next) }
}

async function notify(ids: (string | null | undefined)[], actor: JournalActor, id: string, message: string, requestId?: string) {
  const recipients = [...new Set(ids.filter((value): value is string => Boolean(value) && value !== actor.id))]
  if (recipients.length === 0) return
  try {
    await prisma.notification.createMany({ data: recipients.map(userId => ({
      userId, title: 'Journal workflow', message, type: 'journal', link: '/dashboard/journal?paper=' + id + (requestId ? '&request=' + requestId : ''),
    })) })
  } catch (error) {
    console.error('Journal notification failed after commit', id, error)
  }
}

const participants = (paper: JournalRecord) => [paper.createdById, ...paper.studentAuthors.map(row => row.userId), ...paper.facultyAuthors.map(row => row.userId)]
const wasPublished = (paper: JournalRecord) => Boolean(paper.firstPublishedAt || paper.journalStatus === 'PUBLISHED' || paper.publicationState === 'PUBLISHED')
const statusProblem = (condition: unknown, message: string) => requireJournal(condition, 409, 'INVALID_STATUS_TRANSITION', message)
const editorialRequired = (permission: boolean) => requireJournal(permission, 403, 'FORBIDDEN', 'An Editor must perform this action')

async function version(tx: Transaction, paper: JournalRecord, actor: JournalActor, source: JournalVersionSource, requestId?: string, reason?: string) {
  const last = await tx.journalVersion.findFirst({ where: { journalId: paper.id }, orderBy: { number: 'desc' }, select: { number: true } })
  const row = await tx.journalVersion.create({ data: {
    journalId: paper.id, contentRevision: paper.contentRevision, number: (last?.number ?? 0) + 1,
    snapshot: journalSnapshot(paper), source, reason, createdById: actor.id, sourceRequestId: requestId,
    editorialReviewId: paper.currentEditorialReview?.status === 'APPROVED' ? paper.currentEditorialReview.id : null,
  } })
  await audit(tx, paper.id, actor, 'VERSION_CREATED', { versionId: row.id, targetId: requestId })
  return row
}

export async function createSubmission(actor: JournalActor, input: SubmissionInput) {
  requireJournal(canInitiate(actor.role), 403, 'FORBIDDEN', 'This account cannot create a journal')
  const result = await prisma.$transaction(async tx => {
    const team = await validateTeam(tx, input.team, input.submit)
    const grantIds = [...new Set(input.grantIds ?? [])]
    requireJournal(grantIds.length === (input.grantIds?.length ?? 0), 422, 'INVALID_GRANT', 'Grant links must be distinct')
    if (grantIds.length) {
      const grants = await tx.grantIn.count({ where: {
        id: { in: grantIds }, ...(actor.role === 'SUPERADMIN' ? {} : { OR: [
          { studentAuthors: { some: { userId: actor.id } } }, { facultyAuthors: { some: { userId: actor.id } } },
        ] }),
      } })
      requireJournal(grants === grantIds.length, 422, 'INVALID_GRANT', 'Select grants you are authorized to link')
    }
    const venue = await tx.journalDetails.create({ data: { ...input.venue, impactFactorDate: dateValue(input.venue.impactFactorDate) } })
    const paper = await tx.journalPaper.create({ data: {
      ...input.paper, ...paperData(input.paper), journalDetailsId: venue.id, createdById: actor.id,
      migrationState: 'READY', deletedAt: null, publicationState: 'UNPUBLISHED', submittedAt: null,
    } })
    await saveTeam(tx, paper.id, team)
    if (grantIds.length) await tx.grantInMapping.createMany({ data: grantIds.map(grantInId => ({ grantInId, journalId: paper.id, publicationType: 'JOURNAL' })) })
    await audit(tx, paper.id, actor, 'CREATED', { changes: [change('title', null, paper.title)] })
    const saved = await readJournal(tx, paper.id)
    if (!input.submit) return { id: paper.id, pi: null }
    const attempt = await startPi(tx, saved)
    await audit(tx, paper.id, actor, 'SUBMITTED', { targetId: attempt.id, changes: [change('submitted', false, true)] })
    return { id: paper.id, pi: attempt.assignedPiId }
  }, { maxWait: 5000, timeout: 15_000 })
  await notify([result.pi], actor, result.id, 'A journal has been assigned to you for PI verification.')
  return result.id
}

export async function submitJournal(actor: JournalActor, id: string, revision: number) {
  const pi = await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    requireJournal(permission.submit, 403, 'FORBIDDEN', 'You cannot submit this revision')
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
  await notify([pi], actor, id, 'A journal has been assigned to you for PI verification.')
}

async function applyChanges(tx: Transaction, paper: JournalRecord, input: Omit<EditInput, 'revision'>, actor: JournalActor) {
  const changed = Object.keys(input.paper ?? {}).length || Object.keys(input.venue ?? {}).length || input.team
  requireJournal(changed, 422, 'VALIDATION_ERROR', 'Provide at least one journal change')
  const team = input.team && await validateTeam(tx, input.team, Boolean(paper.submittedAt), paper)
  let journalDetailsId: string | undefined
  if (input.venue && Object.keys(input.venue).length) {
    const existing = venueSnapshot(paper.journalDetails)
    const merged = { ...existing, ...input.venue }
    const venue = await tx.journalDetails.create({ data: { ...merged, impactFactorDate: dateValue(merged.impactFactorDate) } })
    journalDetailsId = venue.id
  }
  await tx.journalPaper.update({ where: { id: paper.id }, data: {
    ...(input.paper && paperData(input.paper)), journalDetailsId, contentRevision: { increment: 1 },
  } })
  if (team) await saveTeam(tx, paper.id, team, paper)
  const updated = await readJournal(tx, paper.id)
  let assignedPi: string | null = null
  const oldPi = paper.facultyAuthors.find(row => row.role === 'PI')
  const nextPi = updated.facultyAuthors.find(row => row.role === 'PI')
  if (updated.submittedAt && (oldPi?.id !== nextPi?.id || oldPi?.userId !== nextPi?.userId)) {
    assignedPi = (await startPi(tx, updated)).assignedPiId
  } else if (updated.submittedAt && updated.currentPiVerification?.status === 'ACCEPTED') {
    await startReview(tx, updated)
  }
  const previous = journalSnapshot(paper)
  const next = journalSnapshot(updated)
  const changes = Object.entries(next).flatMap(([field, value]) => {
    const before = previous[field as keyof typeof previous]
    return JSON.stringify(before) === JSON.stringify(value) ? [] : [change(field, before, value)]
  })
  await audit(tx, paper.id, actor, 'EDITED', { changes })
  if (team) await audit(tx, paper.id, actor, 'AUTHOR_REASSIGNED', { changes: [change('authors', previous.authors, next.authors)] })
  return { updated: await readJournal(tx, paper.id), assignedPi }
}

export async function editJournal(actor: JournalActor, id: string, input: EditInput) {
  const assignedPi = await writeJournal(actor, id, input.revision, async (tx, paper, permission) => {
    requireJournal(permission.edit, 403, 'PUBLISHED_CONTENT_LOCKED', 'Use an author request or open an eligible draft revision')
    const { updated, assignedPi } = await applyChanges(tx, paper, input, actor)
    if (wasPublished(paper)) await version(tx, updated, actor, 'EDITOR_DIRECT_EDIT')
    return assignedPi
  })
  await notify([assignedPi], actor, id, 'You have been assigned as PI for a journal.')
}

export async function decidePi(actor: JournalActor, id: string, revision: number, decision: 'ACCEPTED' | 'REJECTED', comment?: string) {
  const recipients = await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    const attempt = paper.currentPiVerification
    requireJournal(permission.piDecision && attempt?.journalId === id && !attempt.supersededAt, 403, 'FORBIDDEN', 'Only the current assigned PI can decide this verification')
    requireJournal(decision !== 'REJECTED' || comment, 422, 'VALIDATION_ERROR', 'A rejection reason is required')
    requireJournal(paper.facultyAuthors.some(row => row.id === attempt.piMembershipId && row.userId === actor.id && row.role === 'PI'),
      409, 'INVALID_PI', 'The PI assignment changed')
    await validateTeam(tx, teamFromRecord(paper), true, paper)
    await tx.journalPiVerification.update({ where: { id: attempt.id }, data: { status: decision, decidedById: actor.id, decidedAt: new Date(), decisionComment: comment } })
    if (decision === 'ACCEPTED') await startReview(tx, await readJournal(tx, id))
    await audit(tx, id, actor, 'PI_VERIFICATION', { targetId: attempt.id, comment, changes: [change('status', 'PENDING', decision)] })
    return participants(paper)
  })
  await notify(recipients, actor, id, decision === 'ACCEPTED' ? 'The PI accepted journal ownership.' : 'The PI rejected journal ownership.')
}

export async function decideEditorial(actor: JournalActor, id: string, revision: number, decision: 'UNDER_REVIEW' | 'APPROVED' | 'REJECTED' | 'CHANGES_REQUESTED', comment?: string) {
  const recipients = await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    editorialRequired(permission.editorial)
    const pi = await acceptedPi(tx, paper)
    const review = paper.currentEditorialReview
    requireJournal(review?.journalId === id && review.piVerificationId === pi.id && review.contentRevision === paper.contentRevision &&
      !review.supersededAt && (review.status === 'PENDING' || (review.status === 'UNDER_REVIEW' && decision !== 'UNDER_REVIEW')),
    409, 'INVALID_STATUS_TRANSITION', 'This revision is not awaiting that editorial action')
    requireJournal((decision !== 'REJECTED' && decision !== 'CHANGES_REQUESTED') || comment, 422, 'VALIDATION_ERROR', 'An editorial reason is required')
    await validateTeam(tx, teamFromRecord(paper), true, paper)
    await tx.journalEditorialReview.update({ where: { id: review.id }, data: {
      status: decision, reviewerId: actor.id, decidedAt: decision === 'UNDER_REVIEW' ? null : new Date(), decisionComment: comment,
    } })
    await audit(tx, id, actor, 'EDITORIAL_REVIEW', { targetId: review.id, comment, changes: [change('status', review.status, decision)] })
    return participants(paper)
  })
  await notify(recipients, actor, id, 'An editorial review decision is available for your journal.')
}

async function publish(tx: Transaction, paper: JournalRecord, actor: JournalActor, requestId?: string, versionId?: string) {
  const attempt = await acceptedPi(tx, paper)
  const review = paper.currentEditorialReview
  requireJournal(review?.journalId === paper.id && review.status === 'APPROVED' && !review.supersededAt &&
    review.contentRevision === paper.contentRevision && review.piVerificationId === attempt.id,
  409, 'EDITORIAL_APPROVAL_REQUIRED', 'The working revision requires editorial approval')
  await validateTeam(tx, teamFromRecord(paper), true, paper)
  if (versionId) {
    const prepared = await tx.journalVersion.findFirst({ where: { id: versionId, journalId: paper.id, contentRevision: paper.contentRevision } })
    requireJournal(prepared, 409, 'VERSION_CONFLICT', 'That version is stale or belongs to a different journal')
  }
  const live = paper.publishedVersionId && await tx.journalVersion.findFirst({
    where: { id: paper.publishedVersionId, journalId: paper.id }, select: { contentRevision: true },
  })
  statusProblem(paper.publicationState !== 'PUBLISHED' || !live || live.contentRevision !== paper.contentRevision,
    'The current revision is already published')
  const source = requestId ? 'AUTHOR_REQUEST' : wasPublished(paper) ? 'REPUBLICATION' : 'INITIAL_PUBLICATION'
  const row = await version(tx, paper, actor, source, requestId)
  await tx.journalPaper.update({ where: { id: paper.id }, data: {
    publicationState: 'PUBLISHED', publishedVersionId: row.id, isPublic: true, journalStatus: 'PUBLISHED',
    firstPublishedAt: wasPublished(paper) ? paper.firstPublishedAt : new Date(),
  } })
  await audit(tx, paper.id, actor, 'PUBLISHED', { versionId: row.id, targetId: requestId,
    changes: [change('publishedVersionId', paper.publishedVersionId, row.id)] })
}

async function unpublish(tx: Transaction, paper: JournalRecord, actor: JournalActor, requestId?: string) {
  statusProblem(paper.publicationState === 'PUBLISHED', 'This journal is already unpublished')
  await tx.journalPaper.update({ where: { id: paper.id }, data: { publicationState: 'UNPUBLISHED', publishedVersionId: null, isPublic: false } })
  await audit(tx, paper.id, actor, 'UNPUBLISHED', { versionId: paper.publishedVersionId ?? undefined, targetId: requestId,
    changes: [change('publicationState', 'PUBLISHED', 'UNPUBLISHED')] })
}

export async function publicationAction(actor: JournalActor, id: string, revision: number, action: 'publish' | 'unpublish' | 'prepare', versionId?: string) {
  const recipients = await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    editorialRequired(permission.editorial)
    if (action === 'publish') await publish(tx, paper, actor, undefined, versionId)
    else if (action === 'unpublish') await unpublish(tx, paper, actor)
    else {
      await acceptedPi(tx, paper)
      await version(tx, paper, actor, 'EDITOR_DIRECT_EDIT', undefined, 'Prepared for publication')
    }
    return participants(paper)
  })
  if (action !== 'prepare') await notify(recipients, actor, id, action === 'publish' ? 'A journal revision was published.' : 'A journal was unpublished.')
}

export async function makeRequest(actor: JournalActor, id: string, input: RequestInput) {
  const row = await writeJournal(actor, id, input.revision, async (tx, paper, permission) => {
    requireJournal(permission.request, 403, 'FORBIDDEN', 'Only an active author can submit a request')
    statusProblem(Boolean(paper.submittedAt) || paper.publicationState === 'PUBLISHED', 'Submit the journal before making a request')
    statusProblem(input.type !== 'PUBLISH' || paper.publicationState === 'UNPUBLISHED', 'The journal is already public')
    statusProblem(input.type !== 'UNPUBLISH' || paper.publicationState === 'PUBLISHED', 'The journal is already private')
    const existing = await tx.journalRequest.findFirst({ where: {
      journalId: id, type: input.type, ...(input.upgradeTarget && input.upgradeTarget !== 'PAPER_AND_METADATA'
        ? { upgradeTarget: { in: [input.upgradeTarget, 'PAPER_AND_METADATA'] } } : {}),
      status: { in: ['PENDING', 'UNDER_REVIEW'] },
    }, select: { id: true } })
    requireJournal(!existing, 409, 'REQUEST_ALREADY_EXISTS', 'An active request of this type already exists')
    const request = await tx.journalRequest.create({ data: {
      journalId: id, requesterId: actor.id, type: input.type, upgradeTarget: input.upgradeTarget,
      reason: input.reason, description: input.description, proposedChanges: input.proposedChanges,
      baseContentRevision: paper.contentRevision, basePublishedVersionId: paper.publishedVersionId,
    } })
    await audit(tx, id, actor, 'REQUEST_CHANGED', { targetId: request.id, changes: [change('status', null, 'PENDING')] })
    return request
  })
  return row.id
}

export async function processRequest(actor: JournalActor, id: string, requestId: string, revision: number, action: import('zod').infer<typeof requestDecision>['action'], comment?: string) {
  const recipients = await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    requireJournal(!paper.deletedAt, 409, 'INVALID_STATUS_TRANSITION', 'Restore this journal before processing requests')
    const request = await tx.journalRequest.findFirst({ where: { id: requestId, journalId: id } })
    requireJournal(request, 404, 'NOT_FOUND', 'Request not found')
    if (action === 'respond') {
      requireJournal(permission.request && request.requesterId === actor.id, 403, 'FORBIDDEN', 'Only the original requester can answer this clarification')
      requireJournal(comment, 422, 'VALIDATION_ERROR', 'Provide a clarification reply')
      const clarification = (await requestClarifications(tx, [requestId])).get(requestId)
      statusProblem(request.status === 'UNDER_REVIEW' && clarification?.question && !clarification.reply, 'This request is not awaiting a clarification reply')
      await tx.journalRequest.update({ where: { id: request.id }, data: { updatedAt: new Date() } })
      await audit(tx, id, actor, 'REQUEST_CHANGED', { targetId: request.id, comment, changes: [change(requestClarificationField, 'REQUESTED', 'ANSWERED')] })
      return [request.reviewerId]
    }
    if (action === 'cancel') {
      requireJournal(request.requesterId === actor.id, 403, 'FORBIDDEN', 'Only the requester can cancel this request')
      statusProblem(request.status === 'PENDING', 'Only a pending request can be cancelled')
    } else {
      editorialRequired(permission.editorial)
      statusProblem(request.status === 'PENDING' || request.status === 'UNDER_REVIEW', 'This request was already decided')
      statusProblem(action !== 'review' || request.status === 'PENDING', 'This request is already under review')
    }
    requireJournal((action !== 'reject' && action !== 'clarify') || comment, 422, 'VALIDATION_ERROR', 'Provide a decision comment')
    let assignment: string | null = null
    if (action === 'approve') {
      const clarification = (await requestClarifications(tx, [requestId])).get(requestId)
      statusProblem(!clarification?.question || clarification.reply, 'The requester still needs to answer the clarification')
      requireJournal(participants(paper).slice(1).includes(request.requesterId), 409, 'INVALID_STATUS_TRANSITION', 'The requester is no longer an active author')
      requireJournal(request.baseContentRevision === paper.contentRevision && request.basePublishedVersionId === paper.publishedVersionId,
        409, 'VERSION_CONFLICT', 'The journal changed since this request was filed')
      if (request.type === 'PUBLISH') await publish(tx, paper, actor, request.id)
      else if (request.type === 'UNPUBLISH') await unpublish(tx, paper, actor, request.id)
      else {
        const parsed = editSubmission.safeParse({
          ...(request.proposedChanges && typeof request.proposedChanges === 'object' && !Array.isArray(request.proposedChanges) ? request.proposedChanges : {}),
          revision,
        })
        requireJournal(parsed.success && !parsed.data.team, 422, 'VALIDATION_ERROR', 'Invalid stored request changes')
        const { updated, assignedPi } = await applyChanges(tx, paper, parsed.data, actor)
        assignment = assignedPi
        await version(tx, updated, actor, request.upgradeTarget === 'JOURNAL_METADATA' || request.upgradeTarget === 'PAPER_AND_METADATA' ? 'METADATA_UPGRADE' : 'AUTHOR_REQUEST', request.id, comment)
      }
    }
    const status = { review: 'UNDER_REVIEW', clarify: 'UNDER_REVIEW', approve: 'APPROVED', reject: 'REJECTED', cancel: 'CANCELLED' } as const
    await tx.journalRequest.update({ where: { id: request.id }, data: {
      status: status[action], decisionComment: comment, reviewerId: action === 'cancel' ? null : actor.id,
      decidedAt: action === 'review' || action === 'clarify' ? null : new Date(),
    } })
    const changes = [change('status', request.status, status[action])]
    if (action === 'clarify') changes.push(change(requestClarificationField, null, 'REQUESTED'))
    await audit(tx, id, actor, 'REQUEST_CHANGED', { targetId: request.id, comment, changes })
    return [request.requesterId, assignment]
  })
  await notify(recipients, actor, id, action === 'respond' ? 'The author replied to a journal clarification.' : 'Your journal request was updated.', requestId)
}

export async function linkAuthor(actor: JournalActor, id: string, revision: number, group: 'student' | 'faculty', membershipId: string, userId: string) {
  await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    editorialRequired(permission.editorial)
    const member = (group === 'student' ? paper.studentAuthors : paper.facultyAuthors).find(row => row.id === membershipId)
    requireJournal(member, 404, 'NOT_FOUND', 'Author membership not found')
    const account = await tx.user.findUnique({ where: { id: userId }, select: { role: true, email: true, emailVerified: true } })
    requireJournal(member.role !== 'PI' && member.role !== 'TEAM_LEAD', 409, 'INVALID_ACCOUNT_LINK', 'Use a role reassignment for the PI or Team Lead')
    requireJournal(account?.role === (group === 'student' ? 'STUDENT' : 'FACULTY') &&
      account.emailVerified && member.normalizedEmail && account.email?.toLowerCase() === member.normalizedEmail,
    422, 'INVALID_ACCOUNT_LINK', 'The account must have the correct role and a verified email matching the author snapshot')
    requireJournal(![...paper.studentAuthors, ...paper.facultyAuthors].some(row => row.userId === userId),
      409, 'DUPLICATE_AUTHOR', 'This account is already linked to a journal member')
    const data = { userId, linkState: 'LINKED' as const }
    if (group === 'student') await tx.journalStudentAuthor.update({ where: { id: membershipId }, data })
    else await tx.journalTeacherAuthor.update({ where: { id: membershipId }, data })
    await audit(tx, id, actor, 'AUTHOR_LINKED', { targetId: membershipId, changes: [change('userId', member.userId, userId)] })
  })
  await notify([userId], actor, id, 'Your account was linked to a journal author record.')
}

export async function changeDeletion(actor: JournalActor, id: string, revision: number, reason: string, restore: boolean) {
  requireJournal(actor.role === 'SUPERADMIN', 403, 'SUPERADMIN_REQUIRED', 'Only Superadmin can delete or restore journals')
  await writeJournal(actor, id, revision, async (tx, paper, permission) => {
    statusProblem(restore ? permission.restore : permission.delete, restore ? 'This journal is already active' : 'This journal is already deleted')
    const data: Prisma.JournalPaperUncheckedUpdateInput = {
      deletedAt: restore ? null : new Date(), deletedById: restore ? null : actor.id, deletionReason: restore ? null : reason,
      publicationState: 'UNPUBLISHED', isPublic: false, publishedVersionId: null,
    }
    await tx.journalPaper.update({ where: { id }, data })
    await audit(tx, id, actor, restore ? 'RESTORED' : 'SOFT_DELETED', {
      versionId: paper.publishedVersionId ?? undefined, comment: reason,
      changes: [change('deleted', Boolean(paper.deletedAt), !restore), change('publicationState', paper.publicationState, 'UNPUBLISHED')],
    })
  })
}
