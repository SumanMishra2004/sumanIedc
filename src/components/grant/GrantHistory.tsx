'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { toast } from 'sonner'

export function GrantHistory({ grantId, onRestore }: { grantId?: string; onRestore?: () => void }) {
  const [items, setItems] = useState<{ id: string; projectCode?: string; action?: string; createdAt?: string; reason?: string; deletionReason?: string }[]>([])
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(false)
  async function load(next: number) {
    try {
      const r = await fetch(grantId ? `/api/research/grant-in/${grantId}/history?page=${next}` : '/api/research/grant-in/archives')
      if (!r.ok) throw Error()
      const data = await r.json()
      setItems(grantId ? data.events : data.grants); setPage(next); setOpen(true)
    } catch { toast.error('Could not load records') }
  }
  return <section className="space-y-2 p-4"><Button variant="outline" onClick={() => open ? setOpen(false) : void load(1)}>
    {grantId ? 'Grant audit history' : 'Archived grants'}</Button>
    {open && <><ul className="divide-y">{items.map(item => <li key={item.id} className="py-2">
      {item.action ? <>{item.action.replaceAll('_', ' ')} · {new Date(item.createdAt!).toLocaleString()} {item.reason}</> :
        <>{item.projectCode || 'Grant'} · {item.deletionReason} <Button size="sm" variant="outline" onClick={async () => {
          const reason = window.prompt('Reason for restoring this grant')?.trim()
          if (!reason) return
          const r = await fetch(`/api/research/grant-in/${item.id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason }) })
          if (r.ok) { await load(1); onRestore?.() } else toast.error('Could not restore grant')
        }}>Restore</Button></>}
    </li>)}</ul>{!items.length && <p>No records.</p>}
      {grantId && <><Button variant="ghost" disabled={page === 1} onClick={() => void load(page - 1)}>Previous</Button>
        <Button variant="ghost" disabled={items.length < 50} onClick={() => void load(page + 1)}>Next</Button></>}
    </>}</section>
}
