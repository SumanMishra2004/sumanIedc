import { certificatePayload,saveWithEvidence } from "@/lib/research/certificate-evidence";
import { NextRequest, NextResponse } from "next/server";
import { individualSession, managesIndividuals, individualFilters, IndividualFilterError } from "@/lib/research/individual-access";
import prisma from "@/lib/prisma";
import { UserRole, CertificateStatus } from "@prisma/client";
import { certificateSchema } from "@/lib/validations/certificate";

// GET - List all certificates with filtering, search, and pagination
export async function GET(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});
    
    const searchParams = req.nextUrl.searchParams;
    const page = parseInt(searchParams.get("page") || "1");
    const limit = parseInt(searchParams.get("limit") || "10");
    if(!Number.isSafeInteger(page)||page<1||!Number.isSafeInteger(limit)||limit<1||limit>200) return NextResponse.json({error:"Invalid pagination"},{status:400});
    const skip = (page - 1) * limit;

    const where=individualFilters(req.nextUrl.searchParams,"certificate",session.user);
    const [certificates, total] = await Promise.all([
      prisma.certificate.findMany({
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
      prisma.certificate.count({ where }),
    ]);

    return NextResponse.json({
      certificates,
      pagination: {
        total,
        pages: Math.ceil(total / limit),
        page,
        limit,
      },
    });
  } catch (error) {
    if(error instanceof IndividualFilterError)return NextResponse.json({error:error.message},{status:400});
    if(error instanceof SyntaxError || error instanceof Error && error.message==="Invalid evidence") return NextResponse.json({error:"Invalid submission or file"},{status:400});
    console.error("Error fetching certificates:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// POST - Create a new certificate
export async function POST(req: NextRequest) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    if (!session?.user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const {body,file} = await certificatePayload(req);
    if(body.documentUrl && body.documentUrl !== null) return NextResponse.json({error:"Upload certificate evidence with the form"},{status:400});
    const ownerId = managesIndividuals(session.user.role) ? body.userId : session.user.id;
    if (typeof ownerId !== "string" || !/^[a-f0-9]{24}$/i.test(ownerId)) return NextResponse.json({error:"Select an eligible owner"},{status:400});
    const owner = await prisma.user.findUnique({where:{id:ownerId},select:{role:true}});
    if (!owner || !["FACULTY","STUDENT"].includes(owner.role)) return NextResponse.json({error:"Ineligible owner"},{status:400});

    // Validate using Zod schema
    const validation = certificateSchema.safeParse(body);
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
      documentUrl,
      offeredBy,
      dateOfCompletion,
      remark,
      isPublic,
      certificateStatus,
    } = validation.data;

    const certificate = await saveWithEvidence(file,url=>prisma.$transaction(async tx=>{
      const record=await tx.certificate.create({
      data: {
        title,
        description,
        keywords: keywords || [],
        documentUrl:url??null,
        offeredBy,
        dateOfCompletion: new Date(dateOfCompletion),
        remark,
        isPublic: isPublic ?? true,
        certificateStatus: CertificateStatus.SUBMITTED,
        userId: ownerId,
      },
    });

      await tx.auditLog.create({data:{resourceType:"Certificate",resourceId:record.id,actorId:session.user.id,actorRole:session.user.role,actorEmail:session.user.email,action:"CERTIFICATE_SUBMITTED",metadata:{ownerId}}})
      return record
    }));
    return NextResponse.json(certificate, { status: 201 });
  } catch (error) {
    if(error instanceof SyntaxError || error instanceof Error && error.message==="Invalid evidence") return NextResponse.json({error:"Invalid submission or file"},{status:400});
    console.error("Error creating certificate:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// DELETE - Bulk delete certificates (supporting admin action)
export async function DELETE(request: Request) {
  try {
    const session = await individualSession();
    if (!managesIndividuals(session?.user.role)) return NextResponse.json({error:"Administrative access required"},{status:403});
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});

    const { ids } = await request.json()

    if (!ids || !Array.isArray(ids) || ids.length === 0) {
      return NextResponse.json(
        { error: 'IDs array is required' },
        { status: 400 }
      )
    }

    if(ids.length>500 || ids.some(id=>typeof id!=="string"||!/^[a-f0-9]{24}$/i.test(id))) return NextResponse.json({error:"Invalid record IDs"},{status:400});
    const result=await prisma.$transaction(async tx=>{
      const records=await tx.certificate.findMany({where:{id:{in:ids}},select:{id:true,userId:true}});
      const deleted=await tx.certificate.deleteMany({where:{id:{in:ids}}});
      if(records.length) await tx.auditLog.createMany({data:records.map(record=>({actorId:session.user.id,actorEmail:session.user.email,actorRole:session.user.role,resourceId:record.id,resourceType:"Certificate",action:"CERTIFICATE_DELETED",metadata:{ownerId:record.userId}}))});
      return deleted;
    });
    return NextResponse.json({
      message: `Successfully deleted ${result.count} certificate(s)`,
      count: result.count
    })
  } catch (error) {
    if(error instanceof SyntaxError || error instanceof Error && error.message==="Invalid evidence") return NextResponse.json({error:"Invalid submission or file"},{status:400});
    console.error('Error deleting certificates:', error)
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    )
  }
}
