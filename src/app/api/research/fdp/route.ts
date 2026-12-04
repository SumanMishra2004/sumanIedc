import { NextRequest, NextResponse } from "next/server";
import { individualSession, managesIndividuals, individualFilters, IndividualFilterError } from "@/lib/research/individual-access";
import prisma from "@/lib/prisma";
import { UserRole, FDPStatus } from "@prisma/client";
import { fdpSchema } from "@/lib/validations/fdp";

// GET - List all FDPs
export async function GET(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});
    
    // FDP is strictly for Faculty and Admin
    if (!session?.user || (session.user.role !== "FACULTY" && !managesIndividuals(session.user.role))) {
         return NextResponse.json(
            { error: "Unauthorized: only Faculty and Admins can access FDP records" },
            { status: 403 }
        );
    }
    
    const searchParams = req.nextUrl.searchParams;
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "10");
    if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>200) return NextResponse.json({error:"Invalid pagination"},{status:400});
    const skip = (page - 1) * limit;

    const where=individualFilters(req.nextUrl.searchParams,"fdp",session.user);
    const [fdps, total] = await Promise.all([
      prisma.fDP.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              image: true,
            },
          },
        },
      }),
      prisma.fDP.count({ where }),
    ]);

    return NextResponse.json({
      fdps,
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        page,
        limit,
      },
    });
  } catch (error) {
    if(error instanceof IndividualFilterError)return NextResponse.json({error:error.message},{status:400});
    console.error("Error fetching FDPs:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// POST - Create a new FDP
export async function POST(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    // Check auth and role
    if (!session?.user) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (session.user.role !== "FACULTY" && !managesIndividuals(session.user.role)) {
        return NextResponse.json({ error: "Only Faculty can create FDP records" }, { status: 403 });
    }

    const body = await req.json();
    const ownerId = managesIndividuals(session.user.role) ? body.userId : session.user.id;
    if (typeof ownerId !== "string" || !/^[a-f0-9]{24}$/i.test(ownerId)) return NextResponse.json({error:"Select an eligible owner"},{status:400});
    const owner = await prisma.user.findUnique({where:{id:ownerId},select:{role:true}});
    if (!owner || !["FACULTY"].includes(owner.role)) return NextResponse.json({error:"Ineligible owner"},{status:400});
    const validation = fdpSchema.safeParse(body);
    if (!validation.success) {
      return NextResponse.json(
        { error: validation.error.issues[0].message, details: validation.error.issues },
        { status: 400 }
      );
    }

    const {
      title,
      description,
      keywords,
      organizedBy,
      startDate,
      endDate,
      topic,
      duration,
      remark,
      isPublic,
      fdpStatus,
    } = validation.data;

    const fdp = await prisma.$transaction(async tx=>{
      const record=await tx.fDP.create({
      data: {
        title,
        description,
        keywords: keywords || [],
        organizedBy,
        startDate: startDate ? new Date(startDate) : null,
        endDate: endDate ? new Date(endDate) : null,
        topic,
        duration,
        remark,
        isPublic: isPublic ?? false,
        fdpStatus: FDPStatus.SUBMITTED,
        userId: ownerId,
      },
    });

      await tx.auditLog.create({data:{actorId:session.user.id,actorEmail:session.user.email,actorRole:session.user.role,action:"FDP_SUBMITTED",resourceType:"FDP",resourceId:record.id,metadata:{ownerId}}})
      return record
    });
    return NextResponse.json(fdp, { status: 201 });
  } catch (error) {
    console.error("Error creating FDP:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// DELETE - Bulk delete FDPs
export async function DELETE(request: Request) {
  try {
    const session = await individualSession();
    if (!managesIndividuals(session?.user.role)) return NextResponse.json({error:"Administrative access required"},{status:403});
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    const { ids } = await request.json();

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { error: "IDs array is required" },
        { status: 400 }
      );
    }

    if(ids.length>500 || ids.some(id=>typeof id!=="string"||!/^[a-f0-9]{24}$/i.test(id))) return NextResponse.json({error:"Invalid record IDs"},{status:400});
    const result=await prisma.$transaction(async tx=>{
      const records=await tx.fDP.findMany({where:{id:{in:ids}},select:{id:true,userId:true}});
      const deleted=await tx.fDP.deleteMany({where:{id:{in:ids}}});
      if(records.length) await tx.auditLog.createMany({data:records.map(record=>({actorId:session.user.id,actorEmail:session.user.email,actorRole:session.user.role,resourceId:record.id,resourceType:"FDP",action:"FDP_DELETED",metadata:{ownerId:record.userId}}))});
      return deleted;
    });
    return NextResponse.json({
      message: `Successfully deleted ${result.count} FDP(s)`,
      count: result.count,
    });
  } catch (error) {
    console.error("Error deleting FDPs:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
