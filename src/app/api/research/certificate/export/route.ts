import { csvCell } from "@/lib/research/individual-access";

import { NextRequest, NextResponse } from "next/server";
import { individualSession, managesIndividuals, individualFilters, IndividualFilterError } from "@/lib/research/individual-access";
import prisma from "@/lib/prisma";


// GET - Export certificates to CSV
export async function GET(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    if (!session?.user) {
      return NextResponse.json(
        { error: "Unauthorized - Please login" },
        { status: 401 }
      );
    }

    const searchParams = req.nextUrl.searchParams;
    const where=individualFilters(req.nextUrl.searchParams,"certificate",session.user);
    const certificates = await prisma.certificate.findMany({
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

    // Generate CSV content
    const headers = [
      "ID",
      "Title",
      "Description",
      "Offered By",
      "Date of Completion",
      "Keywords",
      "Remark",
      "Is Public",
      "Document URL",
      "User Name",
      "User Email",
      "Created At",
      "Updated At"
    ];

    const csvRows = [
      headers.join(","),
      ...certificates.map((cert) => {
        return [
          cert.id,
          cert.title || "",
          cert.description || "",
          cert.offeredBy || "",
          cert.dateOfCompletion ? new Date(cert.dateOfCompletion).toISOString() : "",
          cert.keywords.join("; "),
          cert.remark || "",
          cert.isPublic,
          cert.documentUrl?.startsWith("/api/research/certificate/evidence/") ? cert.documentUrl : "",
          cert.user.name || "",
          cert.user.email || "",
          new Date(cert.createdAt).toISOString(),
          new Date(cert.updatedAt).toISOString()
        ].map(csvCell).join(",");
      }),
    ];

    const csv = csvRows.join("\n");

    return new NextResponse(csv, {
      headers: {
        "Content-Type": "text/csv",
        "Content-Disposition": `attachment; filename="certificates-${new Date().toISOString()}.csv"`,
      },
    });
  } catch (error) {
    if(error instanceof IndividualFilterError)return NextResponse.json({error:error.message},{status:400});
    console.error("Error exporting certificates:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
