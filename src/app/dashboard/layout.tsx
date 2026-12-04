import { AppSidebar } from "@/components/app-sidebar";
import { getJournalDashboardActor } from "@/lib/research/journal-dashboard";
import { SiteHeader } from "@/components/site-header";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { CompleteProfileDialog } from "@/components/profile/CompleteProfileDialog";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { grantScope } from "@/lib/research/grant-access";

export default async function Layout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const session = await auth();

  const actor = session?.user?.id ? await getJournalDashboardActor(session.user.id) : null;
  const grants = session?.user?.id && actor && actor.role !== "EDITOR"
    ? await prisma.grantIn.findMany({
        where: grantScope(session.user.id, actor.role),
        select: { id: true, projectCode: true },
        orderBy: { createdAt: "desc" },
      })
    : [];

  return (
    <SidebarProvider
      style={
        {
          "--sidebar-width": "calc(var(--spacing) * 72)",
          "--header-height": "calc(var(--spacing) * 12)",
        } as React.CSSProperties
      }
      className="h-screen overflow-hidden"
    >
      <AppSidebar variant="inset" grants={grants} journalRole={actor?.role} />
      <SidebarInset className="min-w-0 overflow-hidden flex flex-col">
        <SiteHeader />
        <div className="flex-1 overflow-y-auto overflow-x-hidden scrollbar-gradient" data-lenis-prevent>
          {children}
        </div>
      </SidebarInset>
      <CompleteProfileDialog />
    </SidebarProvider>
  );
}
