import { randomBytes } from 'node:crypto'
import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import type { EditInput, TeamInput } from '@/lib/validations/chapter-workflow'
import { chapterAccess, requireChapter, type ChapterActor } from './chapter-access'

export type Transaction = Prisma.TransactionClient
export const activeAuthor = {
  OR: [{ removedAt: null }, { removedAt: { isSet: false } }],
} satisfies Prisma.BookChapterStudentAuthorWhereInput
export const paperInclude = {
  studentAuthors: { where: activeAuthor },
  facultyAuthors: { where: activeAuthor },
  currentPiVerification: true,
  currentEditorialReview: true,
} satisfies Prisma.BookChapterInclude
export type ChapterRecord = Prisma.BookChapterGetPayload<{ include: typeof paperInclude }>

export async function readChapter(db: Transaction, id: string) {
  const paper = await db.bookChapter.findUnique({ where: { id }, include: paperInclude })
  requireChapter(paper, 404, 'NOT_FOUND', 'Chapter not found')
  return paper
}

export async function writeChapter<T>(actor: ChapterActor, id: string, revision: number, perform: (tx: Transaction, paper: ChapterRecord, permissions: ReturnType<typeof chapterAccess>) => Promise<T>) {
  return prisma.$transaction(async tx => {
    const paper = await readChapter(tx, id)
    const permissions = chapterAccess(actor, paper)
    requireChapter(permissions.view, 404, 'NOT_FOUND', 'Chapter not found')
    requireChapter(paper.migrationState !== 'PENDING_BACKFILL', 409, 'MIGRATION_REQUIRED', 'This chapter requires its data backfill before it can be edited')
    const locked = await tx.bookChapter.updateMany({
      where: { id, writeRevision: revision },
      data: { writeRevision: { increment: 1 } },
    })
    requireChapter(locked.count === 1, 409, 'CONCURRENT_MODIFICATION', 'The chapter changed. Refresh and try again.')
    return perform(tx, paper, permissions)
  }, { maxWait: 5000, timeout: 15_000 })
}

export const dateValue = (date?: string | null) => date === undefined ? undefined : date ? new Date(date + 'T00:00:00.000Z') : null
export const dateOnly = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null
export const requestClarificationField = 'requestClarification'

export async function requestClarifications(db: Transaction, requestIds: string[]) {
  const result = new Map<string, { question?: string; reply?: string }>()
  if (!requestIds.length) return result
  const events = await db.chapterAuditEvent.findMany({
    where: { action: 'REQUEST_CHANGED', targetId: { in: requestIds }, changes: { some: { field: requestClarificationField } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { targetId: true, comment: true, changes: true },
  })
  for (const event of events) {
    if (!event.targetId || !event.comment) continue
    const marker = event.changes.find(change => change.field === requestClarificationField)?.afterValue
    if (marker === '"REQUESTED"') result.set(event.targetId, { question: event.comment })
    if (marker === '"ANSWERED"') result.set(event.targetId, { ...result.get(event.targetId), reply: event.comment })
  }
  return result
}

const normalizedEmail = (email?: string | null) => email?.trim().toLowerCase() ?? null

export async function validateTeam(tx: Transaction, team: TeamInput, submitting: boolean, paper?: ChapterRecord) {
  const lead = team.students.filter(member => member.role === 'TEAM_LEAD')
  const pi = team.faculty.filter(member => member.role === 'PI')
  requireChapter(lead.length === 1 && lead[0].userId, 422, 'INVALID_TEAM_LEAD', 'Select exactly one registered student Team Lead')
  requireChapter(pi.length <= 1 && (!submitting || pi.length === 1) && (!pi.length || pi[0].userId), 422, 'INVALID_PI', 'Select exactly one registered faculty PI before submitting')
  const ids = [...team.students, ...team.faculty].flatMap(member => member.userId ? [member.userId] : [])
  const accounts = await tx.user.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, email: true, emailVerified: true, role: true, institution: true, department: true, designation: true },
  })
  const existing = new Set<string>()
  const usedEmails = new Set<string>()
  const usedUsers = new Set<string>()
  function checkedAuthor(member: TeamInput['students'][number] | TeamInput['faculty'][number], group: 'STUDENT' | 'FACULTY') {
    const previous = member.id ? (group === 'STUDENT' ? paper?.studentAuthors : paper?.facultyAuthors)?.find(row => row.id === member.id) : undefined
    requireChapter(!member.id || previous, 422, 'INVALID_MEMBERSHIP', 'Author membership does not belong to this chapter')
    requireChapter(!member.id || !existing.has(member.id), 422, 'DUPLICATE_AUTHOR', 'Author membership appears more than once')
    if (member.id) existing.add(member.id)
    const userId = member.userId ?? null
    const account = accounts.find(user => user.id === userId)
    requireChapter(!userId || account?.role === group, 422,
      member.role === 'PI' ? 'INVALID_PI' : member.role === 'TEAM_LEAD' ? 'INVALID_TEAM_LEAD' : 'INVALID_AUTHOR',
      'Select an account with the required chapter role')
    requireChapter((member.role !== 'PI' && member.role !== 'TEAM_LEAD') || account?.emailVerified,
      422, member.role === 'PI' ? 'INVALID_PI' : 'INVALID_TEAM_LEAD', 'The assigned account must have a verified email')
    requireChapter(!previous || previous.userId === userId, 422, 'INVALID_ACCOUNT_LINK', 'Use the account-linking action to change an existing membership link')
    requireChapter(!userId || !usedUsers.has(userId), 409, 'DUPLICATE_AUTHOR', 'An account is listed twice')
    if (userId) usedUsers.add(userId)
    const nameSnapshot = previous?.nameSnapshot ?? account?.name ?? member.name ?? null
    const emailSnapshot = previous?.emailSnapshot ?? account?.email ?? member.email ?? null
    requireChapter(nameSnapshot && (group === 'STUDENT' || emailSnapshot), 422, 'INVALID_AUTHOR', 'Provide each author’s name and each faculty author’s email')
    const email = normalizedEmail(emailSnapshot)
    for (const key of new Set([email, normalizedEmail(account?.email)])) {
      if (!key) continue
      requireChapter(!usedEmails.has(key), 409, 'DUPLICATE_AUTHOR', 'An author email is listed twice')
      usedEmails.add(key)
    }
    return {
      id: member.id, userId, nameSnapshot, emailSnapshot, normalizedEmail: email,
      institutionSnapshot: previous?.institutionSnapshot ?? account?.institution ?? member.institution ?? null,
      departmentSnapshot: previous?.departmentSnapshot ?? account?.department ?? member.department ?? null,
      linkState: userId ? 'LINKED' as const : previous?.linkState ?? 'UNLINKED' as const,
    }
  }
  const students = team.students.map(member => ({ ...checkedAuthor(member, 'STUDENT'), role: member.role }))
  const faculty = team.faculty.map(member => ({
    ...checkedAuthor(member, 'FACULTY'), role: member.role, designationSnapshot:
      paper?.facultyAuthors.find(row => row.id === member.id)?.designationSnapshot ??
      accounts.find(user => user.id === member.userId)?.designation ?? member.designation ?? null,
  }))
  return { students, faculty }
}

export function teamFromRecord(paper: ChapterRecord): TeamInput {
  return {
    students: paper.studentAuthors.map(author => ({ id: author.id, userId: author.userId, role: author.role })),
    faculty: paper.facultyAuthors.map(author => ({ id: author.id, userId: author.userId, role: author.role })),
  }
}

export async function saveTeam(tx: Transaction, bookChapterId: string, team: Awaited<ReturnType<typeof validateTeam>>, actor: ChapterActor, previous?: ChapterRecord) {
  const invitations = []
  const now = new Date()
  const studentIds = previous?.studentAuthors.filter(row => !team.students.some(next => next.id === row.id)).map(row => row.id) ?? []
  const facultyIds = previous?.facultyAuthors.filter(row => !team.faculty.some(next => next.id === row.id)).map(row => row.id) ?? []
  if (studentIds.length) await tx.bookChapterStudentAuthor.updateMany({ where: { id: { in: studentIds } }, data: { removedAt: now } })
  if (facultyIds.length) await tx.bookChapterTeacherAuthor.updateMany({ where: { id: { in: facultyIds } }, data: { removedAt: now } })
  for (const { id, ...row } of team.students) {
    if (id) await tx.bookChapterStudentAuthor.update({ where: { id }, data: row })
    else await tx.bookChapterStudentAuthor.create({ data: { ...row, bookChapterId, removedAt: null } })
  }
  for (const { id, ...row } of team.faculty) {
    if (id) await tx.bookChapterTeacherAuthor.update({ where: { id }, data: row })
    else {
      const invitation = !row.userId && row.normalizedEmail && await tx.facultyVerificationRequest.create({
        data: {
          researchType: 'BOOK_CHAPTER', researchId: bookChapterId, requestedById: actor.id,
          facultyName: row.nameSnapshot, facultyEmail: row.normalizedEmail,
          affiliation: row.institutionSnapshot, department: row.departmentSnapshot,
          verificationToken: randomBytes(48).toString('hex'), tokenExpiry: new Date(Date.now() + 72 * 3600000),
        },
        select: { id: true, facultyName: true, facultyEmail: true, verificationToken: true, tokenExpiry: true },
      })
      if (invitation) invitations.push(invitation)
      await tx.bookChapterTeacherAuthor.create({ data: { ...row, bookChapterId, removedAt: null,
        verificationStatus: invitation ? 'PENDING' : 'ACCEPTED', verificationRequestId: invitation ? invitation.id : null,
      } })
    }
  }
  return invitations
}

export async function acceptedPi(tx: Transaction, paper: ChapterRecord) {
  const attempt = paper.currentPiVerification
  requireChapter(attempt?.bookChapterId === paper.id && attempt.status === 'ACCEPTED' && !attempt.supersededAt,
    409, 'PI_VERIFICATION_REQUIRED', 'An accepted decision from the current PI is required')
  const pi = paper.facultyAuthors.find(row => row.role === 'PI' && row.id === attempt.piMembershipId && row.userId === attempt.assignedPiId)
  const user = pi?.userId && await tx.user.findUnique({ where: { id: pi.userId }, select: { role: true, emailVerified: true } })
  requireChapter(user && user.role === 'FACULTY' && user.emailVerified, 409, 'INVALID_PI', 'The assigned PI is no longer eligible')
  return attempt
}

export async function startPi(tx: Transaction, paper: ChapterRecord) {
  const pi = paper.facultyAuthors.find(row => row.role === 'PI')
  requireChapter(pi?.userId, 422, 'INVALID_PI', 'Select a registered faculty PI')
  const now = new Date()
  if (paper.currentPiVerificationId) await tx.chapterPiVerification.updateMany({
    where: { id: paper.currentPiVerificationId, bookChapterId: paper.id }, data: { supersededAt: now },
  })
  await supersedeReview(tx, paper)
  const attempt = await tx.chapterPiVerification.create({
    data: { bookChapterId: paper.id, piMembershipId: pi.id, assignedPiId: pi.userId, supersededAt: null },
  })
  await tx.bookChapter.update({ where: { id: paper.id }, data: {
    currentPiVerificationId: attempt.id, currentEditorialReviewId: null, submittedAt: now,
  } })
  return attempt
}

export async function supersedeReview(tx: Transaction, paper: ChapterRecord) {
  if (paper.currentEditorialReviewId) await tx.chapterEditorialReview.updateMany({
    where: { id: paper.currentEditorialReviewId, bookChapterId: paper.id }, data: { supersededAt: new Date() },
  })
}

export async function startReview(tx: Transaction, paper: ChapterRecord) {
  const attempt = await acceptedPi(tx, paper)
  await supersedeReview(tx, paper)
  const review = await tx.chapterEditorialReview.create({
    data: { bookChapterId: paper.id, piVerificationId: attempt.id, contentRevision: paper.contentRevision, supersededAt: null },
  })
  await tx.bookChapter.update({ where: { id: paper.id }, data: { currentEditorialReviewId: review.id } })
  return review
}

export function paperData(input: NonNullable<EditInput['paper']>) {
  return { ...input, publicationDate: dateValue(input.publicationDate) }
}

export function venueSnapshot(chapter: ChapterRecord) {
  return { bookTitle: chapter.bookTitle, publisher: chapter.publisher, isbnIssn: chapter.isbnIssn }
}

export function authorSnapshot(author: ChapterRecord['studentAuthors'][number] | ChapterRecord['facultyAuthors'][number]) {
  return {
    id: author.id, userId: author.userId, name: author.nameSnapshot, email: author.emailSnapshot, role: author.role,
    institution: author.institutionSnapshot, department: author.departmentSnapshot,
    designation: 'designationSnapshot' in author ? author.designationSnapshot : null,
    linkState: author.linkState,
  }
}

export function chapterSnapshot(paper: ChapterRecord) {
  const { title, abstract, keywords, imageUrl, paperLink, documentUrl, doi, registrationFees, reimbursement } = paper
  return {
    title, abstract, keywords, imageUrl, paperLink, documentUrl, doi, registrationFees, reimbursement,
    publicationDate: dateOnly(paper.publicationDate), venue: venueSnapshot(paper),
    authors: [...paper.studentAuthors, ...paper.facultyAuthors].map(author => ({
      ...authorSnapshot(author), name: author.nameSnapshot ?? (author.role === 'PI' || author.role === 'CO_PI' ? 'Faculty author' : 'Student author'),
    })),
  }
}
