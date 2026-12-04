import { ExpenditureReview } from '@/components/grant/ExpenditureReview'
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  return <ExpenditureReview grantId={(await params).id} />
}
