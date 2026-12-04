import { redirect } from 'next/navigation'
import { auth } from '@/lib/auth'

export default async function AdminGrantsPage() {
  const role = (await auth())?.user.role
  redirect(role === 'ADMIN' || role === 'SUPERADMIN' ? '/dashboard/grant' : '/dashboard')
}
