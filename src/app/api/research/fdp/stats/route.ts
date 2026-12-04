import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { individualSession, managesIndividuals, individualFilters, IndividualFilterError } from "@/lib/research/individual-access";
import { FDPStatus } from "@prisma/client";

// GET - Get statistics for FDPs
export async function GET(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    if (!session?.user?.email) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const user = await prisma.user.findUnique({
      where: { email: session.user.email },
      select: { id: true, role: true },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (user.role !== "FACULTY" && !managesIndividuals(user.role)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const where=individualFilters(req.nextUrl.searchParams,"fdp",session.user);
    // Get counts
    const [total, submitted, underReview, approved, fdpsForTrends] = await Promise.all([
      prisma.fDP.count({ where }),
      prisma.fDP.count({
        where: { AND:[where,{ fdpStatus: FDPStatus.SUBMITTED }] }
      }),
      prisma.fDP.count({
        where: { AND:[where,{ fdpStatus: FDPStatus.UNDER_REVIEW }] }
      }),
      prisma.fDP.count({
        where: { AND:[where,{ fdpStatus: FDPStatus.APPROVED }] }
      }),
      prisma.fDP.findMany({
        where,
        select: { startDate: true,organizedBy:true },
        orderBy: { startDate: "asc" },
      }),
    ]);

    // Calculate monthWiseCounts based on startDate
    const monthlyCounts: Record<string, number> = {};
    for (const f of fdpsForTrends) {
      const date = f.startDate ? new Date(f.startDate) : null;
      if (date) {
        const monthKey = date.toISOString().slice(0, 7); // YYYY-MM
        monthlyCounts[monthKey] = (monthlyCounts[monthKey] || 0) + 1;
      }
    }

    const monthWiseCounts = Object.entries(monthlyCounts).map(([month, count]) => ({
      month,
      count,
    })).sort((a, b) => a.month.localeCompare(b.month));

    return NextResponse.json({
      total,
      submitted,
      underReview,
      approved,
      monthWiseCounts,
      missingParticipationDate:fdpsForTrends.filter(f=>!f.startDate).length,
      organizers:fdpsForTrends.reduce<Record<string,number>>((counts,f)=>{const key=f.organizedBy||"Unspecified";counts[key]=(counts[key]??0)+1;return counts},Object.create(null)),
    });

  } catch (error) {
    if(error instanceof IndividualFilterError)return NextResponse.json({error:error.message},{status:400});
    console.error("Error fetching FDP stats:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
