export async function loadManagementUsers<Row>(): Promise<Row[]> {
  const rows = new Map<string, Row>()
  let page = 1
  while (true) {
    const response = await fetch(`/api/user?page=${page}&limit=100`, { cache: 'no-store' })
    const result = await response.json()
    if (!response.ok || !result.success) throw new Error(result.error || 'Could not load users')
    for (const row of result.data) rows.set(row.id, row)
    if (!result.pagination.hasMore) return Array.from(rows.values())
    page++
  }
}
