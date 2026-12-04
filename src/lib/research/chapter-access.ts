import type { UserRole } from '@prisma/client'

export type ChapterActor = { id: string; role: UserRole }
type Member = { id: string; userId: string | null; role: string }
export type PaperAccess = {
  createdById: string | null
  deletedAt: Date | null
  submittedAt: Date | null
  firstPublishedAt: Date | null
  bookChapterStatus?: string
  publicationState: 'PUBLISHED' | 'UNPUBLISHED'
  currentPiVerification: { assignedPiId: string | null; status: string } | null
  currentEditorialReview: { status: string } | null
  studentAuthors: Member[]
  facultyAuthors: Member[]
}

export const isEditorial = (role: UserRole) => role === 'EDITOR' || role === 'SUPERADMIN'
export const canAccessChapterDesk = (role: UserRole) => role === 'ADMIN' || isEditorial(role)
export const chapterDeskPath = '/dashboard/book-chapters/manage'
export const canInitiate = (role: UserRole) => role === 'STUDENT' || role === 'FACULTY' || role === 'SUPERADMIN'

export function chapterAccess(actor: ChapterActor, paper: PaperAccess) {
  const editorial = isEditorial(actor.role)
  const author = [...paper.studentAuthors, ...paper.facultyAuthors].some(member => member.userId === actor.id)
  const lead = actor.role === 'STUDENT' && paper.studentAuthors.some(member => member.userId === actor.id && member.role === 'TEAM_LEAD')
  const currentPi = actor.role === 'FACULTY' && paper.currentPiVerification?.assignedPiId === actor.id &&
    paper.facultyAuthors.some(member => member.userId === actor.id && member.role === 'PI')
  const draftEditor = lead || paper.createdById === actor.id
  const mayRevise = !paper.submittedAt || paper.currentPiVerification?.status === 'REJECTED' ||
    paper.currentEditorialReview?.status === 'CHANGES_REQUESTED' || paper.currentEditorialReview?.status === 'REJECTED'
  const active = !paper.deletedAt
  return {
    view: active ? editorial || author || paper.createdById === actor.id : actor.role === 'SUPERADMIN',
    edit: active && (editorial || draftEditor && !paper.firstPublishedAt && paper.bookChapterStatus !== 'PUBLISHED' && paper.publicationState === 'UNPUBLISHED' && mayRevise),
    submit: active && (editorial || draftEditor) && mayRevise,
    piDecision: active && currentPi && paper.currentPiVerification?.status === 'PENDING',
    editorial: active && editorial,
    request: active && author,
    delete: active && actor.role === 'SUPERADMIN',
    restore: !active && actor.role === 'SUPERADMIN',
  }
}

export class ChapterError extends Error {
  constructor(public status: number, public code: string, message: string) { super(message) }
}

export function requireChapter(condition: unknown, status: number, code: string, message: string): asserts condition {
  if (!condition) throw new ChapterError(status, code, message)
}
