import Link from "next/link"
import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { journalDeskPath } from "@/lib/research/journal-access"

const destinations = [
  { title: "Book Chapter management", href: "/dashboard/book-chapters/manage", description: "Review chapters, manage publication, and restore deleted records." },
  { title: "Journal management", href: journalDeskPath, description: "Review submissions and manage publication." },
  { title: "Journal analytics", href: journalDeskPath + "?section=analytics", description: "View journal activity and publication trends." },
  { title: "Deleted journals", href: journalDeskPath + "?view=deleted", description: "Review and restore deleted records." },
  { title: "Users", href: "/dashboard/admin/users", description: "Find accounts and manage user profiles." },
  { title: "Role management", href: "/dashboard/admin/role-management", description: "Review and change account roles." },
  { title: "Access management", href: "/dashboard/admin/special-user", description: "Manage role assignments by email." },
  { title: "Audit logs", href: "/dashboard/admin/audit-logs", description: "Inspect recorded administrative changes." },
]

export default async function SuperadminDashboard() {
  const session = await auth()
  if (!session?.user?.id) redirect("/auth/signin?callbackUrl=/dashboard/superadmin")
  if (session.user.role !== "SUPERADMIN") redirect("/dashboard")

  return (
    <section className="mx-auto w-full max-w-5xl space-y-6 p-4 md:p-6">
      <h1 className="text-2xl font-semibold tracking-tight">Superadmin dashboard</h1>
      <nav aria-label="Superadmin management" className="grid gap-3 sm:grid-cols-2">
        {destinations.map(({ title, href, description }) => (
          <Link key={href} href={href} className="rounded-lg border bg-card p-5 text-card-foreground transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-2 focus-visible:outline-ring">
            <h2 className="font-semibold">{title}</h2>
            <p className="mt-1 text-sm text-muted-foreground">{description}</p>
          </Link>
        ))}
      </nav>
    </section>
  )
}
