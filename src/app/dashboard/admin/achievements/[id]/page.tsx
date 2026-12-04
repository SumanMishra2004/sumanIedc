import { redirect } from "next/navigation"

export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  redirect("/dashboard/admin/achievements?review=" + encodeURIComponent((await params).id))
}
