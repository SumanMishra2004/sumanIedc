import { csvCell } from "@/lib/research/individual-access";

import { NextRequest, NextResponse } from "next/server";
import { individualSession, managesIndividuals, individualFilters, IndividualFilterError } from "@/lib/research/individual-access";
import prisma from "@/lib/prisma";

// GET - Export FDPs to CSV
export async function GET(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    if (!session?.user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    
    const userRole = session.user.role;
    if (userRole !== "FACULTY" && !managesIndividuals(userRole)) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 403 });
    }

    const searchParams = req.nextUrl.searchParams;
    const where=individualFilters(req.nextUrl.searchParams,"fdp",session.user);
    const fdps = await prisma.fDP.findMany({
      where,
      orderBy: { createdAt: "desc" },
      include: {
        user: {
          select: {
            name: true,
            email: true,
          },
        },
      },
    });

    const headers = [
      "ID",
      "Title",
      "Description",
      "Organized By",
      "Start Date",
      "End Date",
      "Topic",
      "Duration",
      "Remark",
      "Keywords",
      "User Name",
      "User Email",
      "Created At",
      "Updated At"
    ];

    const csvRows = [
      headers.join(","),
      ...fdps.map((fdp) => {
        return [
          fdp.id,
          fdp.title || "",
          fdp.description || "",
          fdp.organizedBy || "",
          fdp.startDate ? new Date(fdp.startDate).toISOString() : "",
          fdp.endDate ? new Date(fdp.endDate).toISOString() : "",
          fdp.topic || "",
          fdp.duration || "",
          fdp.remark || "",
          fdp.keywords.join("; "),
          fdp.user.name || "",
          fdp.user.email || "",
          new Date(fdp.createdAt).toISOString(),
          new Date(fdp.updatedAt).toISOString()
        ].map(csvCell).join(",");
      }),
    ];

    const csv = csvRows.join("\n");

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="fdp-records-${new Date().toISOString()}.csv"`,
      },
    });
  } catch (error) {
    if(error instanceof IndividualFilterError)return NextResponse.json({error:error.message},{status:400});
    console.error("Error exporting FDPs:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
