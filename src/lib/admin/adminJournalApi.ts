import axios, { AxiosError } from 'axios'
import { JournalPaper, JournalListResponse, JournalFilters } from '@/types/journal'

const API_BASE_URL = '/api/admin/journals'

export interface AdminJournalStatsResponse {
  total: number
  publicCount: number
  privateCount: number
  avgImpactFactor: number | null
  maxImpactFactor: number | null
  teacherStatusCounts: Array<{ status: string; count: number }>
  journalStatusCounts: Array<{ status: string; count: number }>
  indexingCounts: Array<{ indexing: string; count: number }>
  quartileCounts: Array<{ quartile: string; count: number }>
  scopeCounts: Array<{ scope: string; count: number }>
  departmentCounts: Array<{ department: string; count: number }>
  monthlyTrend: Array<{ month: string; count: number; published: number }>
}

export interface AdminUpdateJournalInput {
  // Paper fields
  teacherStatus?: string
  journalStatus?: string
  isPublic?: boolean
  doi?: string | null
  paperLink?: string | null
  title?: string
  abstract?: string | null
  keywords?: string[]
  coverImage?: string | null
  documentUrl?: string
  registrationFees?: number | null
  reimbursement?: number | null
  publicationDate?: string | Date | null
  updateComment?: string | null
  volume?: number | null
  issue?: number | null
  // JournalDetails fields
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
}

export interface ApiResponse<T> {
  data?: T
  error?: string
}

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

export const getAdminJournalStats = async (): Promise<ApiResponse<AdminJournalStatsResponse>> => {
  try {
    const response = await axios.get<AdminJournalStatsResponse>(`${API_BASE_URL}/stats`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const getAdminJournals = async (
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

export const getAdminJournalById = async (
  id: string
): Promise<ApiResponse<{ journal: JournalPaper }>> => {
  try {
    const response = await axios.get<{ journal: JournalPaper }>(`${API_BASE_URL}/${id}`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const updateAdminJournal = async (
  id: string,
  data: AdminUpdateJournalInput
): Promise<ApiResponse<{ journal: JournalPaper }>> => {
  try {
    const response = await axios.patch<{ journal: JournalPaper }>(`${API_BASE_URL}/${id}`, data)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const deleteAdminJournal = async (id: string): Promise<ApiResponse<{ message: string }>> => {
  try {
    const response = await axios.delete<{ message: string }>(`${API_BASE_URL}/${id}`)
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}

export const bulkDeleteAdminJournals = async (
  ids: string[]
): Promise<ApiResponse<{ message: string; count: number }>> => {
  try {
    const response = await axios.delete<{ message: string; count: number }>(
      '/api/research/journal',
      { data: { ids } }
    )
    return { data: response.data }
  } catch (error) {
    return handleApiError(error)
  }
}
