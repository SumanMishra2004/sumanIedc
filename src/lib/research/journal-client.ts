import type { JournalPagination } from './journal-queries'

type Issue = { field: string; message: string }
type Success<T> = { success: true; data: T; message: string; meta: JournalPagination | null }
type Failure = { success: false; message: string; error: { code: string; details: Issue[] | null } }

export class JournalRequestError extends Error {
  constructor(message: string, public code: string, public issues: Issue[] = []) { super(message) }
}

export async function journalFetch<T>(path: string, options?: RequestInit): Promise<Success<T>> {
  const response = await fetch(path, {
    ...options, cache: 'no-store',
    headers: { ...(options?.body ? { 'Content-Type': 'application/json' } : {}), ...options?.headers },
  })
  let result: Success<T> | Failure
  try { result = await response.json() }
  catch { throw new JournalRequestError('The journal service did not return a readable response.', 'INVALID_RESPONSE') }
  if (!result.success) throw new JournalRequestError(result.message, result.error.code, result.error.details ?? [])
  if (!response.ok) throw new JournalRequestError('The journal request failed.', 'REQUEST_FAILED')
  return result
}

export const journalEndpoint = '/api/research/journal'
export const jsonJournal = (method: string, value: unknown): RequestInit => ({ method, body: JSON.stringify(value) })
