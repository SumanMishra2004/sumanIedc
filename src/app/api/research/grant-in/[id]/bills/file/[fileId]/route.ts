import { billScope } from '@/lib/research/grant-access'
import { NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { readGrantFile } from '@/lib/research/grant-file-storage'

export async function GET(req: Request, context: { params: Promise<{ id: string; fileId: string }> }) {
  const user = (await auth())?.user
  if (!user?.id) return NextResponse.json({ error: 'Sign in required' }, { status: 401 })
  const { id, fileId } = await context.params
  if (!/^[a-f\d]{24}$/i.test(id)) return new Response(null, { status: 404 })
  const bill = await prisma.grantInBill.findFirst({ where: { fileId, grantInId: id, ...billScope(user.id, user.role) }, select: { storageBucketId: true } })
  const version = bill ?? await prisma.grantExpenditureDocumentVersion.findFirst({ where: { fileId,
    bill: { is: { grantInId: id, ...billScope(user.id, user.role) } } }, select: { storageBucketId: true } })
  if (!version) return new Response(null, { status: 404 })
  try {
    const file = await readGrantFile(version.storageBucketId, fileId)
    if (!file.ok) return new Response(null, { status: file.status === 404 ? 404 : 502 })
    return new Response(file.body, { headers: { 'Content-Type': file.headers.get('content-type') ?? 'application/octet-stream',
      'Content-Disposition': new URL(req.url).searchParams.get('preview') === '1' && file.headers.get('content-type') === 'application/pdf' ? 'inline' : 'attachment',
      'Content-Security-Policy': "sandbox", 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch {
    return NextResponse.json({ error: 'Bill storage unavailable' }, { status: 503 })
  }
}
