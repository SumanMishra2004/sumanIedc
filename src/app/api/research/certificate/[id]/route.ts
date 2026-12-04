import { removeGrantFile } from "@/lib/research/grant-file-storage";
import { evidencePrefix,certificatePayload,saveWithEvidence } from "@/lib/research/certificate-evidence";
import { NextRequest, NextResponse } from "next/server";
import { individualSession, managesIndividuals } from "@/lib/research/individual-access";
import prisma from "@/lib/prisma";
import { UserRole, CertificateStatus } from "@prisma/client";
import { certificateSchema } from "@/lib/validations/certificate";
import { sendNotificationEmail } from "@/lib/mail";
// GET - Get single certificate by ID
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({error:"Invalid record ID"},{status:400});

    const certificate = await prisma.certificate.findUnique({
      where: { id },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            image: true
          }
        }
      }
    });

    if (!certificate) {
      return NextResponse.json(
        { error: "Certificate not found" },
        { status: 404 }
      );
    }

    // Access control
    const isOwner = session?.user?.id === certificate.userId;
    const isAdmin = managesIndividuals(session?.user?.role);
    const isPublic = certificate.isPublic;

    if (!isOwner && !isAdmin) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 403 }
      );
    }

    return NextResponse.json(certificate);
  } catch (error) {
    if(error instanceof SyntaxError || error instanceof Error && error.message==="Invalid evidence") return NextResponse.json({error:"Invalid submission or file"},{status:400});
    console.error("Error fetching certificate:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// PATCH - Update certificate
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({error:"Invalid record ID"},{status:400});

    if (!session?.user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    const {body,file} = await certificatePayload(req);

    // Check if certificate exists
    const existingCert = await prisma.certificate.findUnique({
      where: { id }
    });

    if (!existingCert) {
      return NextResponse.json(
        { error: "Certificate not found" },
        { status: 404 }
      );
    }

    if(body.documentUrl && body.documentUrl !== existingCert.documentUrl) return NextResponse.json({error:"Upload certificate evidence with the form"},{status:400});
    const isOwner = session.user.id === existingCert.userId;
    const isAdmin = managesIndividuals(session.user.role);

    if (!isOwner && !isAdmin) {
      return NextResponse.json(
        { error: "Permission denied" },
        { status: 403 }
      );
    }

    // If student, they cannot modify status fields directly
    if (!isAdmin) {
      delete body.certificateStatus;
      delete body.updateComment;
    }

    if(body.expectedUpdatedAt && body.expectedUpdatedAt!==existingCert.updatedAt.toISOString()) return NextResponse.json({error:"Record changed. Refresh before editing."},{status:409});
    const currentStatus = existingCert.certificateStatus;
    const newStatus = body.certificateStatus as CertificateStatus | undefined;

    // Validate final merged record against Zod Schema
    const mergedData = {
      title: body.title !== undefined ? body.title : existingCert.title,
      description: body.description !== undefined ? body.description : existingCert.description,
      keywords: body.keywords !== undefined ? body.keywords : existingCert.keywords,
      documentUrl: body.documentUrl !== undefined ? body.documentUrl : existingCert.documentUrl,
      offeredBy: body.offeredBy !== undefined ? body.offeredBy : existingCert.offeredBy,
      dateOfCompletion: body.dateOfCompletion !== undefined ? body.dateOfCompletion : existingCert.dateOfCompletion,
      remark: body.remark !== undefined ? body.remark : existingCert.remark,
      isPublic: body.isPublic !== undefined ? body.isPublic : existingCert.isPublic,
      certificateStatus: body.certificateStatus !== undefined ? body.certificateStatus : existingCert.certificateStatus,
      updateComment: body.updateComment !== undefined ? body.updateComment : existingCert.updateComment,
    };

    const validationResult = certificateSchema.safeParse(mergedData);
    if (!validationResult.success) {
      return NextResponse.json(
        { error: validationResult.error.issues[0].message, details: validationResult.error.issues },
        { status: 400 }
      );
    }

    // Update certificate in DB
    const dataToUpdate: any = {};
    const directFields = [
      "title",
      "description",
      "keywords",
      "documentUrl",
      "offeredBy",
      "remark",
      "isPublic",
      "certificateStatus",
      "updateComment",
    ];

    for (const field of directFields) {
      if (body[field] !== undefined) {
        dataToUpdate[field] = body[field];
      }
    }

    if (body.dateOfCompletion !== undefined) {
      dataToUpdate.dateOfCompletion = body.dateOfCompletion ? new Date(body.dateOfCompletion) : null;
    }

    // Automated transitions
    if (!isAdmin && currentStatus !== "SUBMITTED") return NextResponse.json({error:"Record is locked for review"},{status:409});
    if (newStatus && !(currentStatus === "SUBMITTED" && !existingCert.updateComment && newStatus === "UNDER_REVIEW" ||
        currentStatus === "UNDER_REVIEW" && (newStatus === "APPROVED" || newStatus === "SUBMITTED" && body.updateComment?.trim())))
      return NextResponse.json({error:"Invalid review transition"},{status:409});
    if (newStatus === "APPROVED" && existingCert.userId === session.user.id) return NextResponse.json({error:"Independent approval required"},{status:403});
    if (currentStatus === "APPROVED" && Object.keys(dataToUpdate).some(key=>key!=="isPublic")) {
      if (!body.reason?.trim()) return NextResponse.json({error:"Provide a reason for reopening this record"},{status:400});
      dataToUpdate.certificateStatus="SUBMITTED";
    }
    if (!isAdmin || newStatus === "APPROVED") dataToUpdate.updateComment=null;
    const updatedCertificate = await saveWithEvidence(file,url=>prisma.$transaction(async tx => {
      if(url) dataToUpdate.documentUrl=url;
      const change = await tx.certificate.updateMany({where:{id,updatedAt:existingCert.updatedAt},data:dataToUpdate});
      if (!change.count) return null;
      const record = await tx.certificate.findUniqueOrThrow({where:{id},include:{user:{select:{name:true,email:true}}}});
      await tx.auditLog.create({data:{actorId:session.user.id,actorEmail:session.user.email,actorRole:session.user.role,
        action:newStatus ? "CERTIFICATE_"+newStatus : existingCert.updateComment && !isAdmin ? "CERTIFICATE_RESUBMITTED" : "CERTIFICATE_UPDATED",
        resourceType:"Certificate",resourceId:id,reason:body.reason || dataToUpdate.updateComment || null,metadata:{ownerId:record.userId},
        oldValue:{status:currentStatus,title:existingCert.title,comment:existingCert.updateComment,isPublic:existingCert.isPublic},
        newValue:{status:record.certificateStatus,title:record.title,comment:record.updateComment,isPublic:record.isPublic}}});
      return record;
    }));
    if (!updatedCertificate) return NextResponse.json({error:"Record changed. Refresh and retry."},{status:409});
    if(existingCert.documentUrl?.startsWith(evidencePrefix) && existingCert.documentUrl!==updatedCertificate.documentUrl && process.env.APPWRITE_CERTIFICATE_BUCKET_ID) {
      await removeGrantFile(process.env.APPWRITE_CERTIFICATE_BUCKET_ID,existingCert.documentUrl.slice(evidencePrefix.length)).catch(()=>console.error("Certificate storage cleanup pending",id));
    }



    // Send notifications on status transitions
    if (newStatus && newStatus !== currentStatus) {
      const notifyUser = async (uId: string, title: string, message: string, type: string) => {
        try {
          await prisma.notification.create({
            data: {
              userId: uId,
              title,
              message,
              type,
              link: `/dashboard/certificate?id=${id}`,
            }
          });
        } catch (err) {
          console.error("Failed to notify user on certificate status update:", err);
        }
      };

      if (newStatus === CertificateStatus.APPROVED) {
        await notifyUser(
          updatedCertificate.userId,
          "Certificate Approved",
          `Your certificate '${updatedCertificate.title}' has been verified and approved by the administrator.`,
          "CERTIFICATE_APPROVED"
        );
        if (updatedCertificate.user?.email) {
          await sendNotificationEmail({
            to: updatedCertificate.user.email,
            recipientName: updatedCertificate.user.name || "User",
            type: "APPROVED",
            resourceType: "certificate",
            resourceTitle: updatedCertificate.title,
            dashboardLink: `/dashboard/certificate?id=${id}`,
          }).catch(err => console.error("[Email] Failed to send email", err))
        }
      }
    }

    // If updateComment was added or modified by admin, notify the owner
    if (isAdmin && body.updateComment && body.updateComment !== existingCert.updateComment) {
      try {
        await prisma.notification.create({
          data: {
            userId: updatedCertificate.userId,
            title: "Revision Requested for Certificate",
            message: `The administrator requested corrections for your certificate '${updatedCertificate.title}'. Reason: ${body.updateComment}`,
            type: "CERTIFICATE_UPDATE_REQUESTED",
            link: `/dashboard/certificate?id=${id}`,
          }
        });
        if (updatedCertificate.user?.email) {
          await sendNotificationEmail({
            to: updatedCertificate.user.email,
            recipientName: updatedCertificate.user.name || "User",
            type: "REVISION",
            resourceType: "certificate",
            resourceTitle: updatedCertificate.title,
            dashboardLink: `/dashboard/certificate?id=${id}`,
            message: body.updateComment,
          }).catch(err => console.error("[Email] Failed to send email", err))
        }
      } catch (err) {
        console.error("Failed to notify user of certificate comment update:", err);
      }
    }

    return NextResponse.json(updatedCertificate);
  } catch (error) {
    if(error instanceof SyntaxError || error instanceof Error && error.message==="Invalid evidence") return NextResponse.json({error:"Invalid submission or file"},{status:400});
    console.error("Error updating certificate:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// DELETE - Delete certificate
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await individualSession();
    if (!session) return NextResponse.json({ error: "Authentication required" }, {status:401});
    if (!managesIndividuals(session.user.role) && !["FACULTY","STUDENT"].includes(session.user.role)) return NextResponse.json({error:"Forbidden"},{status:403});
    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({error:"Invalid record ID"},{status:400});

    if (!session?.user) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // Check ownership
    const existingCert = await prisma.certificate.findUnique({
      where: { id },
      select: { userId: true }
    });

    if (!existingCert) {
      return NextResponse.json(
        { error: "Certificate not found" },
        { status: 404 }
      );
    }

    const isOwner = session.user.id === existingCert.userId;
    const isAdmin = managesIndividuals(session.user.role);

    if (!isOwner && !isAdmin) {
      return NextResponse.json(
        { error: "Permission denied" },
        { status: 403 }
      );
    }

    await prisma.$transaction(async tx=>{
          const record=await tx.certificate.delete({where:{id,...(isAdmin?{}:{userId:session.user.id,certificateStatus:"SUBMITTED" as const})}});
          await tx.auditLog.create({data:{actorId:session.user.id,actorRole:session.user.role,actorEmail:session.user.email,action:"CERTIFICATE_DELETED",resourceType:"Certificate",resourceId:id,metadata:{ownerId:record.userId}}});
        });

    return NextResponse.json({ message: "Certificate deleted successfully" });
  } catch (error) {
    if(error instanceof SyntaxError || error instanceof Error && error.message==="Invalid evidence") return NextResponse.json({error:"Invalid submission or file"},{status:400});
    console.error("Error deleting certificate:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
