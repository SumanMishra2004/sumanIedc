import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import prisma from "@/lib/prisma"

export default async function Page() {
  const session = await auth()
  if (!session?.user?.id) redirect("/auth/signin")
  const requests = await prisma.facultyVerificationRequest.findMany({
    where: { requestedById: session.user.id },
    select: { id: true, facultyName: true, researchType: true, status: true, rejectionReason: true },
    orderBy: { createdAt: "desc" },
  })
  return <section className="mx-auto max-w-4xl space-y-4 p-6">
    <h1 className="text-2xl font-semibold">My faculty verification requests</h1>
    {requests.length === 0 && <p className="text-muted-foreground">You have no verification requests.</p>}
    {requests.map(request => <article key={request.id} className="rounded-lg border bg-card p-4">
      <h2 className="font-medium">{request.facultyName}</h2>
      <p className="text-sm text-muted-foreground">{request.researchType.replaceAll("_", " ")} · {request.status}</p>
      {request.rejectionReason && <p>{request.rejectionReason}</p>}
    </article>)}
  </section>
}
