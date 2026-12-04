import { individualSession } from "@/lib/research/individual-access"
import { redirect } from "next/navigation"
export default async function Layout({children}:{children:React.ReactNode}){const session=await individualSession();if(!session) redirect("/login");if(!["FACULTY","STUDENT","ADMIN","SUPERADMIN"].includes(session.user.role)) redirect("/dashboard");return children}
