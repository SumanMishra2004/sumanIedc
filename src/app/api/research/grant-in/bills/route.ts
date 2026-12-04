import { billScope } from '@/lib/research/grant-access'
import { grantFileUrl } from "@/lib/research/grant-file-storage"
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { UserRole, BillStatus } from "@prisma/client";

export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized. Please login." }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const status = searchParams.get("status") as BillStatus | null;

    const userRole = session.user.role;
    const userId = session.user.id;

    const whereClause: any = {
      isMasterPdf: false,
    };
    const grantId = searchParams.get('grantId')
    if (grantId) {
      if (!/^[a-f\d]{24}$/i.test(grantId)) return new Response(null, { status: 400 })
      whereClause.grantInId = grantId
    }

    if (status) {
      if (!Object.values(BillStatus).includes(status)) {
        return NextResponse.json({ error: "Unknown bill status" }, { status: 400 });
      }
      whereClause.billStatus = status;
    }

    whereClause.AND = [billScope(userId, userRole)]
    const bills = await prisma.grantInBill.findMany({
      where: whereClause,
      include: {
        comments: { orderBy: { createdAt: "asc" } },
        documentVersions: { orderBy: { versionNumber: "desc" }, select: { fileId: true, versionNumber: true, changeReason: true } },
        grantIn: {
          select: {
            id: true,
            projectCode: true,
            amountGranted: true,
            usedAmount: true,
            facultyAuthors: { where: { role: 'FACULTY_PI', verificationStatus: 'ACCEPTED' }, select: { userId: true, user: { select: { name: true } } } },
          }
        },
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true,
          },
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    return NextResponse.json({ bills: bills.map(bill => ({ ...bill, fileUrl: grantFileUrl(bill.grantInId, bill.fileId) })) }, { status: 200 });
  } catch (error: any) {
    console.error("Error fetching bills:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}
