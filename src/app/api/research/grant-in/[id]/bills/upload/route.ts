import { grantScope } from '@/lib/research/grant-access'
import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { grantFileUrl, removeGrantFile, storeGrantFile } from "@/lib/research/grant-file-storage";
import { BillType, BillStatus } from "@prisma/client";
import { notifyBillUploaded } from "@/lib/research/grantNotifications";



export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { id } = await params;
    const grantId = id; // Map id to grantId for consistency
    
    if (session.user.role === "EDITOR") return NextResponse.json({ error: "Financial access restricted" }, { status: 403 });
    // Parse form data
    const formData = await req.formData();
    const file = formData.get("file") as File;
    const billTypeStr = formData.get("billType") as string;
    const customBillType = formData.get("customBillType") as string || null;
    const amountStr = formData.get("amount") as string;
    const billDateStr = formData.get("billDate") as string;

    if (!(file instanceof File) || file.size === 0) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    const title = String(formData.get("title") ?? "").trim()
    const description = String(formData.get("description") ?? "").trim()
    if (!title || !amountStr || !billDateStr || !Object.values(BillType).includes(billTypeStr as BillType) ||
        (billTypeStr === "OTHER" && !customBillType?.trim())) return NextResponse.json({ error: "Provide a title, category, amount, date, and any required custom category" }, { status: 400 })
    // Validate Bill Type
    let billType: BillType = BillType.OTHER;
    if (billTypeStr && Object.values(BillType).includes(billTypeStr as BillType)) {
      billType = billTypeStr as BillType;
    }

    // Amount
    const amount = amountStr ? Number(amountStr) : 0;
    if (!Number.isFinite(amount) || amount <= 0 || (amountStr && !/^\d+(?:\.\d{1,2})?$/.test(amountStr))) {
      return NextResponse.json({ error: "Enter a valid non-negative bill amount" }, { status: 400 });
    }

    // Date
    const billDate = billDateStr ? new Date(billDateStr) : new Date();
    if (Number.isNaN(billDate.getTime())) return NextResponse.json({ error: "Invalid bill date" }, { status: 400 });

    // 1. Upload to Appwrite
    // Check if grant exists
    const grantIn = await prisma.grantIn.findUnique({
      where: { ...grantScope(session.user.id, session.user.role), id: grantId },
      include:{
        facultyAuthors: true,
        studentAuthors: true,
      }
    });
    
    if (!grantIn || (session.user.role === "ADMIN" && grantIn.hideFromAdmin)) {
      return NextResponse.json({ error: "Grant not found" }, { status: 404 });
    }
    if(session.user.role !== "ADMIN" && session.user.role !== "SUPERADMIN"){
    const isFacultyAuthor = grantIn.facultyAuthors.some(fa => fa.userId === session.user.id);
    const isStudentAuthor = grantIn.studentAuthors.some(sa => sa.userId === session.user.id);
    
    if (!isFacultyAuthor && !isStudentAuthor) {
      return NextResponse.json({ error: "Forbidden. You must be an author of this grant to upload bills." }, { status: 403 });
    }
  }
    if (file.size > 10 * 1024 * 1024 || file.type !== 'application/pdf') {
      return NextResponse.json({ error: 'Use a PDF up to 10 MB.' }, { status: 400 })
    }
    const header = Buffer.from(await file.slice(0, 8).arrayBuffer()).toString('hex')
    const signature = { 'application/pdf': '255044462d', 'image/jpeg': 'ffd8ff', 'image/png': '89504e470d0a1a0a' }[file.type]
    if (!signature || !header.startsWith(signature)) return NextResponse.json({ error: 'File content does not match its type' }, { status: 400 })
    const previousBillId = formData.get('previousBillId')
    if (previousBillId && (typeof previousBillId !== 'string' || !/^[a-f\d]{24}$/i.test(previousBillId) ||
      !await prisma.grantInBill.findFirst({ where: { id: previousBillId, grantInId: grantId, userId: session.user.id, billStatus: 'REJECTED' } }))) {
      return NextResponse.json({ error: 'Rejected claim not found' }, { status: 404 })
    }
    const stored = await storeGrantFile(file)
    const bill = await prisma.grantInBill.create({
      data: {
        ...stored, title, description, stage: "SUBMITTED",
        documentVersions: { create: { fileId: stored.fileId, storageBucketId: stored.storageBucketId, uploadedById: session.user.id, versionNumber: 1 } },
        ...(typeof previousBillId === 'string' && previousBillId && { previousBillId }),
        fileUrl: grantFileUrl(grantId, stored.fileId),
        billType: billType,
        customBillType: customBillType,
        billStatus: BillStatus.PENDING,
        billDate: billDate,
        amount: amount,
        isMasterPdf: false,
        userId: session.user.id,
        grantInId: grantId
      }
    }).catch(async error => { await removeGrantFile(stored.storageBucketId, stored.fileId); throw error });

    // Trigger notification
    await notifyBillUploaded(grantId, bill.id).catch(() => console.error("Bill notification failed", bill.id));

    return NextResponse.json(bill, { status: 201 });

  } catch (error: any) {
    console.error("Upload error:", error);
    return NextResponse.json(
      { error: "Unable to store the bill" },
      { status: 500 }
    );
  }
}
