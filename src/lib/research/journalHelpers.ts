/**
 * @file journalHelpers.ts
 * @description Helper functions for journal workflow permissions and business logic.
 *
 * Schema change: JournalPaper no longer has a `role` field on teacher-authors.
 * The PI concept is replaced by a simpler model: any faculty author can perform
 * PI-equivalent actions (accept / reject / request-update).
 */

import { JournalPaper, JournalTeacherAuthor, JournalStudentAuthor, User } from '@prisma/client'
import { TeacherStatus, JournalStatus } from '@prisma/client'
import prisma from '@/lib/prisma'

// ─── Type Definitions ────────────────────────────────────────────────────────

export interface JournalWithAuthors extends JournalPaper {
  facultyAuthors: (JournalTeacherAuthor & { user: User | null })[]
  studentAuthors: (JournalStudentAuthor & { user: User })[]
}

export interface JournalPermissions {
  canView: boolean
  canEdit: boolean
  canUpdateStatus: boolean
  canPublish: boolean
  canDelete: boolean
  isFacultyAuthor: boolean
  isAuthor: boolean
}

// ─── Authorship helpers ──────────────────────────────────────────────────────

export function isFacultyAuthor(journal: JournalWithAuthors, userId: string): boolean {
  return journal.facultyAuthors.some((a) => a.userId === userId)
}

export function isStudentAuthor(journal: JournalWithAuthors, userId: string): boolean {
  return journal.studentAuthors.some((a) => a.userId === userId)
}

export function isAuthor(journal: JournalWithAuthors, userId: string): boolean {
  return isFacultyAuthor(journal, userId) || isStudentAuthor(journal, userId)
}

// ─── Permission helpers ──────────────────────────────────────────────────────

export function canViewJournal(
  journal: JournalWithAuthors,
  userId: string | null,
  userRole: string | null
): boolean {
  if (journal.isPublic) return true
  if (!userId || !userRole) return false
  if (isAuthor(journal, userId)) return true
  if (['FACULTY', 'EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole)) return true
  return false
}

export function canEditJournal(
  journal: JournalWithAuthors,
  userId: string,
  userRole: string
): boolean {
  if (journal.teacherStatus === TeacherStatus.PUBLISHED) {
    return ['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole)
  }
  if (isAuthor(journal, userId)) return true
  if (['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole)) return true
  return false
}

/**
 * Any faculty author (or editor/admin) can accept / reject / request updates.
 */
export function canUpdateJournalStatus(
  journal: JournalWithAuthors,
  userId: string,
  userRole: string
): boolean {
  if (isFacultyAuthor(journal, userId)) return true
  if (['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole)) return true
  return false
}

export function canPublishJournal(
  journal: JournalWithAuthors,
  userId: string,
  userRole: string
): boolean {
  return (
    ['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole) &&
    journal.teacherStatus === TeacherStatus.ACCEPTED
  )
}

export function canResubmitJournal(
  journal: JournalWithAuthors,
  userId: string,
  userRole: string
): boolean {
  if (journal.teacherStatus !== TeacherStatus.UPDATE) return false
  return isAuthor(journal, userId)
}

export function canDeleteJournal(
  journal: JournalWithAuthors,
  userId: string,
  userRole: string
): boolean {
  if (journal.teacherStatus === TeacherStatus.PUBLISHED) {
    return ['ADMIN', 'SUPERADMIN'].includes(userRole)
  }
  if (isFacultyAuthor(journal, userId)) return true
  if (['ADMIN', 'SUPERADMIN'].includes(userRole)) return true
  return false
}

export function getJournalPermissions(
  journal: JournalWithAuthors,
  userId: string | null,
  userRole: string | null
): JournalPermissions {
  if (!userId || !userRole) {
    return {
      canView: journal.isPublic,
      canEdit: false,
      canUpdateStatus: false,
      canPublish: false,
      canDelete: false,
      isFacultyAuthor: false,
      isAuthor: false,
    }
  }

  return {
    canView: canViewJournal(journal, userId, userRole),
    canEdit: canEditJournal(journal, userId, userRole),
    canUpdateStatus: canUpdateJournalStatus(journal, userId, userRole),
    canPublish: canPublishJournal(journal, userId, userRole),
    canDelete: canDeleteJournal(journal, userId, userRole),
    isFacultyAuthor: isFacultyAuthor(journal, userId),
    isAuthor: isAuthor(journal, userId),
  }
}

// ─── Workflow state helpers ──────────────────────────────────────────────────

export function canTransitionToStatus(
  currentStatus: TeacherStatus,
  newStatus: TeacherStatus,
  userRole: string
): { allowed: boolean; reason?: string } {
  if (currentStatus === TeacherStatus.UPLOADED && newStatus === TeacherStatus.ACCEPTED)
    return { allowed: true }
  if (currentStatus === TeacherStatus.UPLOADED && newStatus === TeacherStatus.REJECTED)
    return { allowed: true }
  if (currentStatus === TeacherStatus.UPLOADED && newStatus === TeacherStatus.UPDATE)
    return { allowed: true }
  if (currentStatus === TeacherStatus.UPDATE && newStatus === TeacherStatus.UPLOADED)
    return { allowed: true }
  if (currentStatus === TeacherStatus.ACCEPTED && newStatus === TeacherStatus.UPDATE)
    return { allowed: true }
  if (currentStatus === TeacherStatus.ACCEPTED && newStatus === TeacherStatus.PUBLISHED) {
    if (['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole)) return { allowed: true }
    return { allowed: false, reason: 'Only editors and admins can publish journals' }
  }
  if (currentStatus === TeacherStatus.PUBLISHED) {
    if (['EDITOR', 'ADMIN', 'SUPERADMIN'].includes(userRole)) return { allowed: true }
    return {
      allowed: false,
      reason: 'Published journals can only be modified by editors and admins',
    }
  }
  return { allowed: false, reason: 'Invalid status transition' }
}

export function validateJournalForStatus(
  journal: JournalPaper,
  targetStatus: TeacherStatus
): { valid: boolean; errors: string[] } {
  const errors: string[] = []
  if (targetStatus === TeacherStatus.PUBLISHED) {
    if (!journal.doi) errors.push('DOI is required before publishing')
    if (!journal.publicationDate) errors.push('Publication date is required before publishing')
    if (!journal.abstract) errors.push('Abstract is required before publishing')
    if (journal.keywords.length < 3) errors.push('At least 3 keywords are required')
  }
  return { valid: errors.length === 0, errors }
}

// ─── Query helpers ───────────────────────────────────────────────────────────

export function getJournalQueryFilter(userId: string, userRole: string) {
  if (['EDITOR', 'ADMIN', 'SUPERADMIN', 'FACULTY'].includes(userRole)) return {}
  if (userRole === 'STUDENT') {
    return {
      OR: [
        { isPublic: true },
        { studentAuthors: { some: { userId } } },
        { facultyAuthors: { some: { userId } } },
      ],
    }
  }
  return { isPublic: true }
}

/** Fetch a JournalPaper with all author relations */
export async function getJournalWithAuthors(journalId: string): Promise<JournalWithAuthors | null> {
  return prisma.journalPaper.findUnique({
    where: { id: journalId },
    include: {
      facultyAuthors: { include: { user: true } },
      studentAuthors: { include: { user: true } },
    },
  })
}

/** Generate a unique serial-style label (kept for notification messages only) */
export async function generateJournalSerialNo(): Promise<string> {
  const year = new Date().getFullYear()
  const count = await prisma.journalPaper.count()
  return `JRN-${year}-${String(count + 1).padStart(4, '0')}`
}

// ─── Notification helpers ────────────────────────────────────────────────────

export interface JournalNotificationData {
  journalId: string
  journalTitle: string
  actionType: 'submitted' | 'accepted' | 'rejected' | 'update_requested' | 'published'
  actorName: string
  message?: string
}

export function getNotificationRecipients(
  journal: JournalWithAuthors,
  actionType: JournalNotificationData['actionType'],
  actorId: string
): string[] {
  const recipients: Set<string> = new Set()

  switch (actionType) {
    case 'submitted':
      // Notify all faculty authors
      journal.facultyAuthors.forEach((a) => {
        if (a.userId && a.userId !== actorId) recipients.add(a.userId)
      })
      break

    case 'accepted':
    case 'rejected':
    case 'update_requested':
    case 'published':
      journal.facultyAuthors.forEach((a) => {
        if (a.userId && a.userId !== actorId) recipients.add(a.userId)
      })
      journal.studentAuthors.forEach((a) => {
        if (a.userId !== actorId) recipients.add(a.userId)
      })
      break
  }

  return Array.from(recipients)
}

export function createNotificationMessage(data: JournalNotificationData): {
  title: string
  message: string
  type: string
  link: string
} {
  const baseLink = `/dashboard/journal`

  switch (data.actionType) {
    case 'submitted':
      return {
        title: 'New Journal Submission',
        message: `${data.actorName} submitted "${data.journalTitle}" for review.`,
        type: 'journal_submitted',
        link: baseLink,
      }
    case 'accepted':
      return {
        title: 'Journal Accepted',
        message: `${data.actorName} accepted "${data.journalTitle}". It is ready for publishing.`,
        type: 'journal_accepted',
        link: baseLink,
      }
    case 'rejected':
      return {
        title: 'Journal Rejected',
        message: `${data.actorName} rejected "${data.journalTitle}". ${data.message ?? ''}`,
        type: 'journal_rejected',
        link: baseLink,
      }
    case 'update_requested':
      return {
        title: 'Journal Update Required',
        message: `${data.actorName} requested updates to "${data.journalTitle}". ${data.message ?? ''}`,
        type: 'journal_update_requested',
        link: baseLink,
      }
    case 'published':
      return {
        title: 'Journal Published',
        message: `"${data.journalTitle}" has been published by ${data.actorName}.`,
        type: 'journal_published',
        link: baseLink,
      }
    default:
      return {
        title: 'Journal Update',
        message: `"${data.journalTitle}" has been updated.`,
        type: 'journal_update',
        link: baseLink,
      }
  }
}
