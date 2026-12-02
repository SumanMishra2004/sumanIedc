import {
  TeacherStatus,
  JournalStatus,
  JournalScope,
  JournalReviewType,
  JournalAccessType,
  JournalIndexing,
  JournalQuartile,
  JournalPublicationMode,
} from "@prisma/client"

// ─── Users ───────────────────────────────────────────────────────────────────

export interface User {
  id: string
  name: string | null
  email: string | null
  image?: string | null
  department?: string | null
}

// ─── Authors ─────────────────────────────────────────────────────────────────

export interface JournalAuthor {
  id: string
  userId: string | null
  journalId: string
  verificationStatus?: string
  verificationRequestId?: string | null
  user: User | null
}

// ─── JournalDetails ──────────────────────────────────────────────────────────
// Journal-level metadata (one entry per journal publication venue).

export interface JournalDetails {
  id: string
  journalName: string
  publisher: string | null
  issn: string | null
  scope: JournalScope
  reviewType: JournalReviewType
  accessType: JournalAccessType
  indexing: JournalIndexing
  quartile: JournalQuartile
  impactFactor: number | null
  impactFactorDate: Date | string | null
  publicationMode: JournalPublicationMode
  createdAt: Date | string
  updatedAt: Date | string
}

// ─── JournalPaper ─────────────────────────────────────────────────────────────
// Individual paper record linked to a JournalDetails entry.

export interface JournalPaper {
  id: string
  title: string
  abstract: string | null
  keywords: string[]

  coverImage: string | null
  documentUrl: string | null

  publicationDate: Date | string | null
  doi: string | null
  paperLink: string | null
  volume: number | null
  issue: number | null
  registrationFees: number | null
  reimbursement: number | null

  journalDetailsId: string
  journalDetails: JournalDetails

  studentAuthors: JournalAuthor[]
  facultyAuthors: JournalAuthor[]

  journalStatus: JournalStatus
  teacherStatus: TeacherStatus

  isPublic: boolean
  updateComment: string | null

  createdAt: Date | string
  updatedAt: Date | string
}

// ─── Flat view for components that need a merged shape ───────────────────────
// Many list / table components expect a single flat object.
// This merges JournalPaper fields with the parent JournalDetails fields.

export type Journal = JournalPaper & {
  // Promoted from journalDetails for convenience
  journalName: string
  publisher: string | null
  issn: string | null
  scope: JournalScope
  reviewType: JournalReviewType
  accessType: JournalAccessType
  indexing: JournalIndexing
  quartile: JournalQuartile
  impactFactor: number | null
  impactFactorDate: Date | string | null
  publicationMode: JournalPublicationMode
  // Legacy alias kept for backwards compatibility in existing UI components
  imageUrl: string | null
}

// ─── List response ────────────────────────────────────────────────────────────

export interface JournalListResponse {
  journals: JournalPaper[]
  pagination: {
    total: number
    page: number
    limit: number
    totalPages: number
  }
}

// ─── Filters ─────────────────────────────────────────────────────────────────

export interface JournalFilters {
  page?: number
  limit?: number
  sortBy?: string
  sortOrder?: "asc" | "desc"
  journalStatus?: JournalStatus
  teacherStatus?: TeacherStatus
  isPublic?: boolean
  scope?: JournalScope
  reviewType?: JournalReviewType
  accessType?: JournalAccessType
  indexing?: JournalIndexing
  quartile?: JournalQuartile
  publicationMode?: JournalPublicationMode
  keyword?: string
  publisher?: string
  search?: string
  createdFrom?: string
  createdTo?: string
  publishedFrom?: string
  publishedTo?: string
  minRegistrationFees?: number
  maxRegistrationFees?: number
  minReimbursement?: number
  maxReimbursement?: number
  minImpactFactor?: number
  maxImpactFactor?: number
  facultyAuthorIds?: string[]
  studentAuthorIds?: string[]
}

// ─── Create / Update inputs ───────────────────────────────────────────────────

export interface CreateJournalDetailsInput {
  journalName: string
  publisher?: string
  issn?: string
  scope: JournalScope
  reviewType: JournalReviewType
  accessType: JournalAccessType
  indexing: JournalIndexing
  quartile?: JournalQuartile
  impactFactor?: number
  impactFactorDate?: string | Date
  publicationMode: JournalPublicationMode
}

export interface CreateJournalPaperInput {
  title: string
  abstract?: string
  keywords?: string[]
  coverImage?: string
  documentUrl?: string
  publicationDate?: string | Date
  doi?: string
  paperLink?: string
  volume?: number
  issue?: number
  registrationFees?: number
  reimbursement?: number
  journalDetailsId?: string            // provide existing, or omit to create inline
  journalDetails?: CreateJournalDetailsInput  // create new details inline
  journalStatus?: JournalStatus
  teacherStatus?: TeacherStatus
  isPublic?: boolean
  studentAuthorIds?: string[]
  facultyAuthorIds?: string[]
  principalInvestigatorId?: string
}

/** Legacy alias used by existing API callers */
export type CreateJournalInput = CreateJournalPaperInput & CreateJournalDetailsInput

export type UpdateJournalInput = Partial<CreateJournalInput>

// ─── Stats response ───────────────────────────────────────────────────────────

export interface JournalStatsResponse {
  total: number
  publicCount: number
  privateCount: number
  statusCounts: Array<{
    status: TeacherStatus
    count: number
  }>
  journalStatusCounts: Array<{
    status: JournalStatus
    count: number
  }>
  scopeCounts: Array<{
    scope: JournalScope
    count: number
  }>
  indexingCounts: Array<{
    indexing: JournalIndexing
    count: number
  }>
  financials: {
    totalRegistrationFees: number
    totalReimbursement: number
    avgRegistrationFees: number
    avgReimbursement: number
    avgImpactFactor: number
  }
  recentJournals: JournalPaper[]
  monthlyTrend: Array<{ month: string; count: number }>
  dailyTrend: Array<{ date: string; count: number }>
  weeklyTrend: Array<{ week: string; count: number }>
}
