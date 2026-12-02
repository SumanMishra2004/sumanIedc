import axios, { AxiosError } from 'axios'
import {
  JournalPaper,
  JournalListResponse,
  JournalFilters,
  CreateJournalInput,
} from '@/types/journal'

const API_BASE_URL = '/api/research/journal'

// ─── Shared types ─────────────────────────────────────────────────────────────

export interface UpdateJournalInput {
  // Paper fields
  title?: string
  abstract?: string | null
  keywords?: string[]
  coverImage?: string | null
  documentUrl?: string
  publicationDate?: string | Date | null
  doi?: string | null
  paperLink?: string | null
  volume?: number | null
  issue?: number | null
  registrationFees?: number | null
  reimbursement?: number | null
  updateComment?: string | null
  isPublic?: boolean
  teacherStatus?: string
  // JournalDetails fields (inline update)
  journalName?: string
  publisher?: string | null
  issn?: string | null
  scope?: string
  reviewType?: string
  accessType?: string
  indexing?: string
  quartile?: string
  publicationMode?: string
  impactFactor?: number | null
  impactFactorDate?: string | Date | null
  // Author lists
  studentAuthorIds?: string[]
  facultyAuthorIds?: string[]
}

export interface JournalStatsResponse {
  userRole: string
  total: number
  publicCount: number
  privateCount: number
  statusCounts: Array<{ status: string; count: number }>
  journalStatusCounts: Array<{ status: string; count: number }>
  scopeCounts: Array<{ scope: string; count: number }>
  indexingCounts: Array<{ indexing: string; count: number }>
  financials: {
    totalRegistrationFees: number
    totalReimbursement: number
    avgRegistrationFees: number
    avgReimbursement: number
    avgImpactFactor: number
  }
  monthlyTrend: Array<{ month: string; count: number }>
  dailyTrend: Array<{ date: string; count: number }>
  weeklyTrend: Array<{ week: string; count: number }>
  recentJournals: Array<{
    id: string
    title: string
    scope: string
    indexing: string
    teacherStatus: string
    impactFactor: number | null
    createdAt: string
    journalDetails?: { journalName?: string }
  }>
}

export interface BulkDeleteResponse {
  message: string
  count: number
}

export interface ApiResponse<T> {
  data?: T
  error?: string
}

// ─── Error handler ────────────────────────────────────────────────────────────

const handleApiError = (error: unknown): { error: string } => {
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<{ error?: string; message?: string }>
    return {
      error:
        axiosError.response?.data?.error ??
        axiosError.response?.data?.message ??
        axiosError.message ??
        'An unexpected error occurred',
    }
  }
  return { error: 'An unexpected error occurred' }
}

// ─── List ─────────────────────────────────────────────────────────────────────

export const getJournals = async (
  filters?: JournalFilters
): Promise<ApiResponse<JournalListResponse>> => {
  try {
    const params = new URLSearchParams()
    if (filters) {
      Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          params.append(key, String(value))
        }
      })
    }
    const response = await axios.get<JournalListResponse>(`${API_BASE_URL}?${params.toString()}`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Single ───────────────────────────────────────────────────────────────────

export const getJournalById = async (
  id: string
): Promise<ApiResponse<{ journal: JournalPaper }>> => {
  try {
    const response = await axios.get<{ journal: JournalPaper }>(`${API_BASE_URL}/${id}`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Create ───────────────────────────────────────────────────────────────────

export const createJournal = async (
  data: CreateJournalInput
): Promise<ApiResponse<{ journal: JournalPaper }>> => {
  try {
    const response = await axios.post<{ journal: JournalPaper }>(API_BASE_URL, data)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Update ───────────────────────────────────────────────────────────────────

export const updateJournal = async (
  id: string,
  data: UpdateJournalInput
): Promise<ApiResponse<{ journal: JournalPaper }>> => {
  try {
    const response = await axios.patch<{ journal: JournalPaper }>(`${API_BASE_URL}/${id}`, data)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Delete ───────────────────────────────────────────────────────────────────

export const deleteJournal = async (id: string): Promise<ApiResponse<{ message: string }>> => {
  try {
    const response = await axios.delete<{ message: string }>(`${API_BASE_URL}/${id}`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const bulkDeleteJournals = async (
  ids: string[]
): Promise<ApiResponse<BulkDeleteResponse>> => {
  try {
    const response = await axios.delete<BulkDeleteResponse>(API_BASE_URL, { data: { ids } })
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export const getJournalStats = async (): Promise<ApiResponse<JournalStatsResponse>> => {
  try {
    const response = await axios.get<JournalStatsResponse>(`${API_BASE_URL}/stats`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Export ───────────────────────────────────────────────────────────────────

export const exportJournalsToCSV = async (
  filters?: JournalFilters
): Promise<ApiResponse<Blob>> => {
  try {
    const params = new URLSearchParams()
    if (filters) {
      Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          params.append(key, String(value))
        }
      })
    }
    const response = await axios.get(`${API_BASE_URL}/export?${params.toString()}`, {
      responseType: 'blob',
    })
    const url = window.URL.createObjectURL(new Blob([response.data]))
    const link = document.createElement('a')
    link.href = url
    link.setAttribute('download', `journals-${new Date().toISOString()}.csv`)
    document.body.appendChild(link)
    link.click()
    link.remove()
    window.URL.revokeObjectURL(url)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Workflow actions ─────────────────────────────────────────────────────────

export const acceptJournal = async (
  id: string
): Promise<ApiResponse<{ journal: JournalPaper; message: string }>> => {
  try {
    const response = await axios.post<{ journal: JournalPaper; message: string }>(
      `${API_BASE_URL}/${id}/accept`
    )
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const rejectJournal = async (
  id: string,
  reason: string
): Promise<ApiResponse<{ journal: JournalPaper; message: string }>> => {
  try {
    const response = await axios.post<{ journal: JournalPaper; message: string }>(
      `${API_BASE_URL}/${id}/reject`,
      { reason }
    )
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const requestJournalUpdate = async (
  id: string,
  updateComment: string
): Promise<ApiResponse<{ journal: JournalPaper; message: string }>> => {
  try {
    const response = await axios.post<{ journal: JournalPaper; message: string }>(
      `${API_BASE_URL}/${id}/request-update`,
      { updateComment }
    )
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const publishJournal = async (
  id: string
): Promise<ApiResponse<{ journal: JournalPaper; message: string }>> => {
  try {
    const response = await axios.post<{ journal: JournalPaper; message: string }>(
      `${API_BASE_URL}/${id}/publish`
    )
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const resubmitJournal = async (
  id: string
): Promise<ApiResponse<{ journal: JournalPaper; message: string }>> => {
  try {
    const response = await axios.post<{ journal: JournalPaper; message: string }>(
      `${API_BASE_URL}/${id}/resubmit`
    )
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

// ─── Convenience wrappers ─────────────────────────────────────────────────────

export const toggleJournalVisibility = (id: string, isPublic: boolean) =>
  updateJournal(id, { isPublic })

export const updateJournalTeacherStatus = (
  id: string,
  teacherStatus: string,
  updateComment?: string
) => updateJournal(id, { teacherStatus, updateComment })

export const searchJournals = (
  searchTerm: string,
  filters?: Omit<JournalFilters, 'search'>
) => getJournals({ ...filters, search: searchTerm })

export const getPublicJournals = (filters?: Omit<JournalFilters, 'isPublic'>) =>
  getJournals({ ...filters, isPublic: true })

export const getJournalsByTeacherStatus = (
  teacherStatus: string,
  filters?: Omit<JournalFilters, 'teacherStatus'>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => getJournals({ ...filters, teacherStatus: teacherStatus as any })

export const getJournalsByScope = (
  scope: string,
  filters?: Omit<JournalFilters, 'scope'>
// eslint-disable-next-line @typescript-eslint/no-explicit-any
) => getJournals({ ...filters, scope: scope as any })

// ─── Public API ───────────────────────────────────────────────────────────────

const BASE_URL = '/api/public/journal'

export async function fetchJournals(filters: JournalFilters = {}): Promise<JournalListResponse> {
  const params: Record<string, string | number | boolean | undefined> = {}
  if (filters.page !== undefined) params.page = filters.page
  if (filters.limit !== undefined) params.limit = filters.limit
  if (filters.sortBy) params.sortBy = filters.sortBy
  if (filters.sortOrder) params.sortOrder = filters.sortOrder
  if (filters.journalStatus) params.journalStatus = filters.journalStatus
  if (filters.teacherStatus) params.teacherStatus = filters.teacherStatus
  if (filters.isPublic !== undefined) params.isPublic = String(filters.isPublic)
  if (filters.scope) params.scope = filters.scope
  if (filters.reviewType) params.reviewType = filters.reviewType
  if (filters.accessType) params.accessType = filters.accessType
  if (filters.indexing) params.indexing = filters.indexing
  if (filters.quartile) params.quartile = filters.quartile
  if (filters.publicationMode) params.publicationMode = filters.publicationMode
  if (filters.keyword) params.keyword = filters.keyword
  if (filters.publisher) params.publisher = filters.publisher
  if (filters.search) params.search = filters.search
  if (filters.createdFrom) params.createdFrom = filters.createdFrom
  if (filters.createdTo) params.createdTo = filters.createdTo
  if (filters.publishedFrom) params.publishedFrom = filters.publishedFrom
  if (filters.publishedTo) params.publishedTo = filters.publishedTo
  if (filters.minRegistrationFees !== undefined) params.minRegistrationFees = filters.minRegistrationFees
  if (filters.maxRegistrationFees !== undefined) params.maxRegistrationFees = filters.maxRegistrationFees
  if (filters.minReimbursement !== undefined) params.minReimbursement = filters.minReimbursement
  if (filters.maxReimbursement !== undefined) params.maxReimbursement = filters.maxReimbursement
  if (filters.minImpactFactor !== undefined) params.minImpactFactor = filters.minImpactFactor
  if (filters.maxImpactFactor !== undefined) params.maxImpactFactor = filters.maxImpactFactor

  const { data } = await axios.get<JournalListResponse>(BASE_URL, { params })
  return data
}

export async function fetchJournalById(id: string): Promise<JournalPaper> {
  const { data } = await axios.get<JournalPaper>(`${BASE_URL}/${id}`)
  return data
}
