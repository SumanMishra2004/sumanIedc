import { NextRequest, NextResponse } from 'next/server'
import { PATCH as updateBill } from '../route'

export async function PATCH(req: NextRequest, context: { params: Promise<{ id: string; billId: string }> }) {
  const body = await req.clone().json().catch(() => null)
  if (!body || !['ACCEPT', 'REJECT'].includes(body.action)) {
    return NextResponse.json({ error: 'Invalid verification action' }, { status: 400 })
  }
  const response = await updateBill(req, context)
  if (!response.ok || body.action === 'REJECT') return response
  const { bill } = await response.json()
  return NextResponse.json(bill)
}
