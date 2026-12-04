import { PrismaClient } from '@prisma/client'

// Set DATABASE_URL explicitly. The default invocation only inspects legacy records.
if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for the intended database')
const args = process.argv.slice(2)
if (args.some(arg => arg !== '--apply')) throw new Error('Usage: node prisma/import-book-chapters.mjs [--apply]')
const apply = args.includes('--apply')
const db = new PrismaClient()
const pending = { $or: [{ migrationState: { $exists: false } }, { migrationState: 'PENDING_BACKFILL' }] }
const totals = { inspected: 0, legacyPublic: 0, needsReconciliation: 0, imported: 0 }

async function inspect(tx, id) {
  const chapter = await tx.bookChapter.findUnique({ where: { id }, include: {
    studentAuthors: { include: { user: { select: { name: true, email: true } } } },
    facultyAuthors: { include: { user: { select: { name: true, email: true } } } },
  } })
  if (!chapter || chapter.migrationState !== 'PENDING_BACKFILL') return
  totals.inspected++
  const publicBeforeCutover = chapter.isPublic && chapter.bookChapterStatus === 'PUBLISHED'
  if (publicBeforeCutover) totals.legacyPublic++
  totals.needsReconciliation++
  if (!apply) return

  const authors = []
  for (const [group, members] of [['student', chapter.studentAuthors], ['faculty', chapter.facultyAuthors]]) {
    for (const member of members) {
      const verification = group === 'faculty' && member.verificationRequestId
        ? await tx.facultyVerificationRequest.findFirst({ where: { id: member.verificationRequestId, researchType: 'BOOK_CHAPTER', researchId: id } }) : null
      const name = member.nameSnapshot ?? member.user?.name ?? verification?.facultyName ?? null
      const email = member.emailSnapshot ?? member.user?.email ?? verification?.facultyEmail ?? null
      const data = { nameSnapshot: name, emailSnapshot: email, normalizedEmail: email?.trim().toLowerCase() ?? null,
        linkState: member.userId ? 'LINKED' : 'UNLINKED', institutionSnapshot: member.institutionSnapshot ?? verification?.affiliation ?? null,
        departmentSnapshot: member.departmentSnapshot ?? verification?.department ?? null }
      const delegate = group === 'student' ? tx.bookChapterStudentAuthor : tx.bookChapterTeacherAuthor
      await delegate.update({ where: { id: member.id }, data })
      authors.push({ name: name || (group === 'faculty' ? 'Faculty author' : 'Student author'), role: member.role, userId: member.userId })
    }
  }
  let publishedVersionId = null
  if (publicBeforeCutover) {
    const snapshot = { title: chapter.title, abstract: chapter.abstract, keywords: chapter.keywords, doi: chapter.doi,
      publicationDate: chapter.publicationDate?.toISOString().slice(0,10) ?? null, imageUrl: safeLink(chapter.imageUrl),
      paperLink: safeLink(chapter.paperLink), venue: { bookTitle: chapter.bookTitle, publisher: chapter.publisher, isbnIssn: chapter.isbnIssn }, authors }
    const version = await tx.chapterVersion.create({ data: { bookChapterId: id, number: 1, contentRevision: 0,
      source: 'LEGACY_PUBLIC_IMPORT', snapshot } })
    publishedVersionId = version.id
  }
  await tx.bookChapter.update({ where: { id }, data: { migrationState: 'NEEDS_REMEDIATION', writeRevision: 0, contentRevision: 0,
    publicationState: publicBeforeCutover ? 'PUBLISHED' : 'UNPUBLISHED', publishedVersionId,
    updatedAt: chapter.updatedAt } })
  await tx.chapterAuditEvent.create({ data: { bookChapterId: id, action: 'LEGACY_MIGRATED', versionId: publishedVersionId,
    comment: 'Imported legacy state. Creator, PI decision and editorial approval require independent evidence.', changes: [] } })
  totals.imported++
}
function safeLink(value) {
  if (!value || !URL.canParse(value)) return null
  const url = new URL(value)
  return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password ? value : null
}
try {
  let cursor
  while (true) {
    const batch = await db.bookChapter.findRaw({
      filter: { ...pending, ...(cursor && { _id: { $gt: cursor } }) },
      options: { projection: { _id: 1 }, sort: { _id: 1 }, limit: 100 },
    })
    if (!batch.length) break
    for (const { _id: { $oid: id } } of batch) {
      if (apply) await db.$transaction(tx => inspect(tx, id), { timeout: 60000 })
      else await inspect(db, id)
    }
    cursor = batch.at(-1)._id
  }
  console.log({ mode: apply ? 'apply' : 'preview', ...totals })
} finally {
  await db.$disconnect()
}
