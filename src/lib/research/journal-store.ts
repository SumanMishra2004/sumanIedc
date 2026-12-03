import { Prisma } from '@prisma/client'
import prisma from '@/lib/prisma'
import type { EditInput, TeamInput } from '@/lib/validations/journal-workflow'
import { journalAccess, requireJournal, type JournalActor } from './journal-access'

export type Transaction = Prisma.TransactionClient
export const activeAuthor = {
  OR: [{ removedAt: null }, { removedAt: { isSet: false } }],
} satisfies Prisma.JournalStudentAuthorWhereInput
export const paperInclude = {
  journalDetails: true,
  studentAuthors: { where: activeAuthor },
  facultyAuthors: { where: activeAuthor },
  currentPiVerification: true,
  currentEditorialReview: true,
} satisfies Prisma.JournalPaperInclude
export type JournalRecord = Prisma.JournalPaperGetPayload<{ include: typeof paperInclude }>

export async function readJournal(db: Transaction, id: string) {
  const paper = await db.journalPaper.findUnique({ where: { id }, include: paperInclude })
  requireJournal(paper, 404, 'NOT_FOUND', 'Journal not found')
  return paper
}

export async function writeJournal<T>(actor: JournalActor, id: string, revision: number, perform: (tx: Transaction, paper: JournalRecord, permissions: ReturnType<typeof journalAccess>) => Promise<T>) {
  return prisma.$transaction(async tx => {
    const paper = await readJournal(tx, id)
    const permissions = journalAccess(actor, paper)
    requireJournal(permissions.view, 404, 'NOT_FOUND', 'Journal not found')
    requireJournal(paper.migrationState !== 'PENDING_BACKFILL', 409, 'MIGRATION_REQUIRED', 'This journal requires its data backfill before it can be edited')
    const locked = await tx.journalPaper.updateMany({
      where: { id, writeRevision: revision },
      data: { writeRevision: { increment: 1 } },
    })
    requireJournal(locked.count === 1, 409, 'CONCURRENT_MODIFICATION', 'The journal changed. Refresh and try again.')
    return perform(tx, paper, permissions)
  }, { maxWait: 5000, timeout: 15_000 })
}

export const dateValue = (date?: string | null) => date === undefined ? undefined : date ? new Date(date + 'T00:00:00.000Z') : null
export const dateOnly = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null
export const requestClarificationField = 'requestClarification'

export async function requestClarifications(db: Transaction, requestIds: string[]) {
  const result = new Map<string, { question?: string; reply?: string }>()
  if (!requestIds.length) return result
  const events = await db.journalAuditEvent.findMany({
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

export async function validateTeam(tx: Transaction, team: TeamInput, submitting: boolean, paper?: JournalRecord) {
  const lead = team.students.filter(member => member.role === 'TEAM_LEAD')
  const pi = team.faculty.filter(member => member.role === 'PI')
  requireJournal(lead.length === 1 && lead[0].userId, 422, 'INVALID_TEAM_LEAD', 'Select exactly one registered student Team Lead')
  requireJournal(pi.length <= 1 && (!submitting || pi.length === 1) && (!pi.length || pi[0].userId), 422, 'INVALID_PI', 'Select exactly one registered faculty PI before submitting')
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
    requireJournal(!member.id || previous, 422, 'INVALID_MEMBERSHIP', 'Author membership does not belong to this journal')
    requireJournal(!member.id || !existing.has(member.id), 422, 'DUPLICATE_AUTHOR', 'Author membership appears more than once')
    if (member.id) existing.add(member.id)
    const userId = member.userId ?? null
    const account = accounts.find(user => user.id === userId)
    requireJournal(!userId || account?.role === group, 422,
      member.role === 'PI' ? 'INVALID_PI' : member.role === 'TEAM_LEAD' ? 'INVALID_TEAM_LEAD' : 'INVALID_AUTHOR',
      'Select an account with the required journal role')
    requireJournal((member.role !== 'PI' && member.role !== 'TEAM_LEAD') || account?.emailVerified,
      422, member.role === 'PI' ? 'INVALID_PI' : 'INVALID_TEAM_LEAD', 'The assigned account must have a verified email')
    requireJournal(!previous || previous.userId === userId, 422, 'INVALID_ACCOUNT_LINK', 'Use the account-linking action to change an existing membership link')
    requireJournal(!userId || !usedUsers.has(userId), 409, 'DUPLICATE_AUTHOR', 'An account is listed twice')
    if (userId) usedUsers.add(userId)
    const nameSnapshot = previous?.nameSnapshot ?? account?.name ?? member.name ?? null
    const emailSnapshot = previous?.emailSnapshot ?? account?.email ?? member.email ?? null
    requireJournal(nameSnapshot && (group === 'STUDENT' || emailSnapshot), 422, 'INVALID_AUTHOR', 'Provide each author’s name and each faculty author’s email')
    const email = normalizedEmail(emailSnapshot)
    for (const key of new Set([email, normalizedEmail(account?.email)])) {
      if (!key) continue
      requireJournal(!usedEmails.has(key), 409, 'DUPLICATE_AUTHOR', 'An author email is listed twice')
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

export function teamFromRecord(paper: JournalRecord): TeamInput {
  return {
    students: paper.studentAuthors.map(author => ({ id: author.id, userId: author.userId, role: author.role })),
    faculty: paper.facultyAuthors.map(author => ({ id: author.id, userId: author.userId, role: author.role })),
  }
}

export async function saveTeam(tx: Transaction, journalId: string, team: Awaited<ReturnType<typeof validateTeam>>, previous?: JournalRecord) {
  const now = new Date()
  const studentIds = previous?.studentAuthors.filter(row => !team.students.some(next => next.id === row.id)).map(row => row.id) ?? []
  const facultyIds = previous?.facultyAuthors.filter(row => !team.faculty.some(next => next.id === row.id)).map(row => row.id) ?? []
  if (studentIds.length) await tx.journalStudentAuthor.updateMany({ where: { id: { in: studentIds } }, data: { removedAt: now } })
  if (facultyIds.length) await tx.journalTeacherAuthor.updateMany({ where: { id: { in: facultyIds } }, data: { removedAt: now } })
  for (const { id, ...row } of team.students) {
    if (id) await tx.journalStudentAuthor.update({ where: { id }, data: row })
    else await tx.journalStudentAuthor.create({ data: { ...row, journalId, removedAt: null } })
  }
  for (const { id, ...row } of team.faculty) {
    if (id) await tx.journalTeacherAuthor.update({ where: { id }, data: row })
    else await tx.journalTeacherAuthor.create({ data: { ...row, journalId, removedAt: null } })
  }
}

export async function acceptedPi(tx: Transaction, paper: JournalRecord) {
  const attempt = paper.currentPiVerification
  requireJournal(attempt?.journalId === paper.id && attempt.status === 'ACCEPTED' && !attempt.supersededAt,
    409, 'PI_VERIFICATION_REQUIRED', 'An accepted decision from the current PI is required')
  const pi = paper.facultyAuthors.find(row => row.role === 'PI' && row.id === attempt.piMembershipId && row.userId === attempt.assignedPiId)
  const user = pi?.userId && await tx.user.findUnique({ where: { id: pi.userId }, select: { role: true, emailVerified: true } })
  requireJournal(user && user.role === 'FACULTY' && user.emailVerified, 409, 'INVALID_PI', 'The assigned PI is no longer eligible')
  return attempt
}

export async function startPi(tx: Transaction, paper: JournalRecord) {
  const pi = paper.facultyAuthors.find(row => row.role === 'PI')
  requireJournal(pi?.userId, 422, 'INVALID_PI', 'Select a registered faculty PI')
  const now = new Date()
  if (paper.currentPiVerificationId) await tx.journalPiVerification.updateMany({
    where: { id: paper.currentPiVerificationId, journalId: paper.id }, data: { supersededAt: now },
  })
  await supersedeReview(tx, paper)
  const attempt = await tx.journalPiVerification.create({
    data: { journalId: paper.id, piMembershipId: pi.id, assignedPiId: pi.userId, supersededAt: null },
  })
  await tx.journalPaper.update({ where: { id: paper.id }, data: {
    currentPiVerificationId: attempt.id, currentEditorialReviewId: null, submittedAt: now,
  } })
  return attempt
}

export async function supersedeReview(tx: Transaction, paper: JournalRecord) {
  if (paper.currentEditorialReviewId) await tx.journalEditorialReview.updateMany({
    where: { id: paper.currentEditorialReviewId, journalId: paper.id }, data: { supersededAt: new Date() },
  })
}

export async function startReview(tx: Transaction, paper: JournalRecord) {
  const attempt = await acceptedPi(tx, paper)
  await supersedeReview(tx, paper)
  const review = await tx.journalEditorialReview.create({
    data: { journalId: paper.id, piVerificationId: attempt.id, contentRevision: paper.contentRevision, supersededAt: null },
  })
  await tx.journalPaper.update({ where: { id: paper.id }, data: { currentEditorialReviewId: review.id } })
  return review
}

export function paperData(input: NonNullable<EditInput['paper']>) {
  return { ...input, publicationDate: dateValue(input.publicationDate) }
}

export function venueSnapshot(venue: JournalRecord['journalDetails']) {
  return {
    journalName: venue.journalName, publisher: venue.publisher, issn: venue.issn, scope: venue.scope,
    reviewType: venue.reviewType, accessType: venue.accessType, indexing: venue.indexing,
    quartile: venue.quartile, publicationMode: venue.publicationMode, impactFactor: venue.impactFactor,
    impactFactorDate: dateOnly(venue.impactFactorDate),
  }
}

export function authorSnapshot(author: JournalRecord['studentAuthors'][number] | JournalRecord['facultyAuthors'][number]) {
  return {
    id: author.id, userId: author.userId, name: author.nameSnapshot, email: author.emailSnapshot, role: author.role,
    institution: author.institutionSnapshot, department: author.departmentSnapshot,
    designation: 'designationSnapshot' in author ? author.designationSnapshot : null,
    linkState: author.linkState,
  }
}

export function journalSnapshot(paper: JournalRecord) {
  const { title, abstract, keywords, coverImage, paperLink, documentUrl, doi, volume, issue, registrationFees, reimbursement } = paper
  return {
    title, abstract, keywords, coverImage, paperLink, documentUrl, doi, volume, issue, registrationFees, reimbursement,
    publicationDate: dateOnly(paper.publicationDate), venue: venueSnapshot(paper.journalDetails),
    authors: [...paper.studentAuthors, ...paper.facultyAuthors].map(author => ({
      ...authorSnapshot(author), name: author.nameSnapshot ?? (author.role === 'PI' || author.role === 'CO_PI' ? 'Faculty author' : 'Student author'),
    })),
  }
}
