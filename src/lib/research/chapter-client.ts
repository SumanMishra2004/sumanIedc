import type { ChapterPagination } from './chapter-queries'

type Issue = { field: string; message: string }
type Success<T> = { success: true; data: T; message: string; meta: ChapterPagination | null }
type Failure = { success: false; message: string; error: { code: string; details: Issue[] | null } }

export class ChapterRequestError extends Error {
  constructor(message: string, public code: string, public issues: Issue[] = []) { super(message) }
}

export async function chapterFetch<T>(path: string, options?: RequestInit): Promise<Success<T>> {
  const response = await fetch(path, {
    ...options, cache: 'no-store',
    headers: { ...(options?.body ? { 'Content-Type': 'application/json' } : {}), ...options?.headers },
  })
  let result: Success<T> | Failure
  try { result = await response.json() }
  catch { throw new ChapterRequestError('The chapter service did not return a readable response.', 'INVALID_RESPONSE') }
  if (!result.success) throw new ChapterRequestError(result.message, result.error.code, result.error.details ?? [])
  if (!response.ok) throw new ChapterRequestError('The chapter request failed.', 'REQUEST_FAILED')
  return result
}

export const chapterEndpoint = '/api/research/book-chapter'
export const jsonChapter = (method: string, value: unknown): RequestInit => ({ method, body: JSON.stringify(value) })
