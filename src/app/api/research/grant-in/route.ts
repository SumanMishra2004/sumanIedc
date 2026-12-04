import { changeGrantArchive } from '@/lib/research/grant-archive'
import { grantScope, billScope } from '@/lib/research/grant-access'
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { GrantInRole, GrantInStatus, UserRole } from "@prisma/client";
import { NextRequest, NextResponse } from "next/server";
import { GrantInPOSTRequestBodyData } from "@/types/grant-in";
import { revalidateTag } from "next/cache";
import { grantFileUrl } from "@/lib/research/grant-file-storage"
import { notifyGrantApplied } from "@/lib/research/grantNotifications";
import { canViewAllResearch, isFacultyOrHigher } from "@/lib/auth/permissions";

/* ----------------------------
   Request Body Interfaces
----------------------------- */
// Interfaces moved to @/types/grant-in.ts

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })
    console.log("GrantIn POST Session:", session);
    /* ----------------------------
       1. Auth Check
    ----------------------------- */
    if (!session) {
      return NextResponse.json(
        { message: "Unauthorized. Please login." },
        { status: 401 },
      );
    }

    const userId = session.user.id;
    const userRole = session.user.role;
    if (userRole === UserRole.STUDENT || userRole === UserRole.EDITOR) {
  return NextResponse.json({ message: "Students cannot create grants." }, { status: 403 })
}
    // EDITOR / ADMIN / SUPERADMIN have no special grant-creation restrictions beyond the PI check below
    /* ----------------------------
       2. Parse Body
    ----------------------------- */
    const body: GrantInPOSTRequestBodyData = await req.json();

    if (userRole === UserRole.FACULTY) {
      const others = (body.facultyAuthors ?? []).filter(person => person.teacherId !== userId)
      if (others.some(person => person.role === GrantInRole.FACULTY_PI)) return NextResponse.json({ message: 'The creator must be the only PI' }, { status: 400 });
      body.facultyAuthors = [{ teacherId: userId, role: GrantInRole.FACULTY_PI }, ...others];
    }
    const {
      projectCode,
      applicationDate,
      grantDate,
      durationOfProject,
      amountGranted,
      usedAmount,
      isPublic,
      facultyAuthors,
      studentAuthors,
    } = body;

    /* ----------------------------
       3. Required Validation
    ----------------------------- */
    if (!applicationDate) {
      return NextResponse.json(
        { message: "applicationDate is required." },
        { status: 400 },
      );
    }

    if (!facultyAuthors || facultyAuthors.length === 0) {
      return NextResponse.json(
        { message: "At least one Faculty Author is required." },
        { status: 400 },
      );
    }

    /* ----------------------------
       4. Must Have One PI Always
    ----------------------------- */
    const hasPI = facultyAuthors.filter((f) => f.role === GrantInRole.FACULTY_PI).length === 1;

    if (!hasPI) {
      return NextResponse.json(
        { message: "At least one Faculty PI is compulsory." },
        { status: 400 },
      );
    }

    /* ----------------------------
       5. FACULTY User Rule:
          Faculty must be PI or CoPI
    ----------------------------- */
    if (userRole === UserRole.FACULTY) {
      const sessionFacultyEntry = facultyAuthors.find(
        (f) => f.teacherId === userId,
      );

      if (!sessionFacultyEntry) {
        return NextResponse.json(
          {
            message:
              "Faculty/Editor creating the grant must be included as PI or Co-PI.",
          },
          { status: 403 },
        );
      }

      if (
        sessionFacultyEntry.role !== GrantInRole.FACULTY_PI
      ) {
        return NextResponse.json(
          {
            message:
              "Faculty/Editor creator must have role FACULTY_PI or FACULTY_COPI.",
          },
          { status: 403 },
        );
      }
    }

    /* ----------------------------
       6. ADMIN / SUPERADMIN Rule:
          Must assign a faculty PI
    ----------------------------- */
    if (userRole === UserRole.ADMIN || userRole === UserRole.SUPERADMIN) {
      const piFaculty = facultyAuthors.find(
        (f) => f.role === GrantInRole.FACULTY_PI,
      );

      if (!piFaculty) {
        return NextResponse.json(
          {
            message:
              "Admin must compulsorily assign one Faculty PI to create GrantIn.",
          },
          { status: 400 },
        );
      }
    }

    /* ----------------------------
       7. Date Validation
    ----------------------------- */
    const appDate = new Date(applicationDate);
    if (isNaN(appDate.getTime())) {
      return NextResponse.json(
        { message: "Invalid applicationDate format." },
        { status: 400 },
      );
    }

    const grantDateParsed = grantDate ? new Date(grantDate) : null;
    if (grantDate && isNaN(grantDateParsed!.getTime())) {
      return NextResponse.json(
        { message: "Invalid grantDate format." },
        { status: 400 },
      );
    }

    /* ----------------------------
       8. Amount Safety
    ----------------------------- */
    if (amountGranted && amountGranted < 0)
      return NextResponse.json(
        { message: "amountGranted cannot be negative." },
        { status: 400 },
      );

    if (usedAmount && usedAmount < 0)
      return NextResponse.json(
        { message: "usedAmount cannot be negative." },
        { status: 400 },
      );

    if (amountGranted && usedAmount && usedAmount > amountGranted)
      return NextResponse.json(
        { message: "usedAmount cannot exceed amountGranted." },
        { status: 400 },
      );

    /* ----------------------------
       9. Duplicate Prevention
    ----------------------------- */
    if (usedAmount != null && usedAmount !== 0) return NextResponse.json({ message: 'Used amount is calculated from paid claims' }, { status: 400 });
    const studentIds = studentAuthors?.map(member => member.studentId) ?? [];
    if (studentIds.some(id => !/^[a-f\d]{24}$/i.test(id)) || await prisma.user.count({ where: { id: { in: studentIds }, role: UserRole.STUDENT } }) !== studentIds.length) return NextResponse.json({ message: 'Invalid or duplicate student' }, { status: 400 });
    const facultyIds = facultyAuthors.map((f) => f.teacherId);
    if (new Set(facultyIds).size !== facultyIds.length) {
      return NextResponse.json(
        { message: "Duplicate Faculty Authors detected." },
        { status: 400 },
      );
    }

    /* ----------------------------
       10. Faculty Existence Check
    ----------------------------- */
    const facultyUsers = await prisma.user.findMany({
      where: {
        id: { in: facultyIds },
        role: { in: [UserRole.FACULTY, UserRole.EDITOR, UserRole.ADMIN, UserRole.SUPERADMIN] },
      },
    });

    if (facultyUsers.length !== facultyIds.length) {
      return NextResponse.json(
        { message: "Some faculty IDs are invalid." },
        { status: 400 },
      );
    }

    /* ----------------------------
       11. Transaction Create
    ----------------------------- */
    const newGrant = await prisma.grantIn.create({
      data: {
        projectCode: projectCode ?? null,
        applicationDate: appDate,
        grantDate: grantDateParsed,
        durationOfProject: durationOfProject ?? null,

        amountGranted: amountGranted ?? null,
        usedAmount: 0,

        isPublic: isPublic ?? false,
        createdById: session.user.id,
        hideFromAdmin: userRole === UserRole.SUPERADMIN && !!body.hideFromAdmin,

        facultyAuthors: {
          create: facultyAuthors.map((f) => ({
            userId: f.teacherId,
            role: f.role,
          })),
        },

        studentAuthors: {
          create: studentAuthors?.map((s) => ({
            userId: s.studentId,
          })),
        },
      },

      include: {
        facultyAuthors: {
          include: {
            user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } },
          },
        },
        studentAuthors: {
          include: {
            user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } },
          },
        },
      },
    });

    // Invalidate the sidebar grants cache for all authors involved so the
    // sidebar updates immediately on next navigation without waiting for the
    // 5-minute revalidation window.
    const involvedUserIds = new Set<string>([userId!])
    newGrant.facultyAuthors.forEach((fa) => { if (fa.userId) involvedUserIds.add(fa.userId) })
    newGrant.studentAuthors.forEach((sa) => involvedUserIds.add(sa.userId))
    involvedUserIds.forEach((id) => revalidateTag(`grants-sidebar-${id}`, {}))
    // Revalidate the admin shared cache for all-grants view
    revalidateTag(`grants-sidebar-all`, {})

    // Trigger notification
    await notifyGrantApplied(newGrant.id);

    return NextResponse.json(
      {
        message: "GrantIn Created Successfully ✅",
        grant: newGrant,
      },
      { status: 201 },
    );
  } catch (error) {
    console.error("GrantIn POST Error:", error);

    return NextResponse.json(
      { message: "Internal Server Error" },
      { status: 500 },
    );
  }
}

interface GrantInGETQueryParams {
    projectCode?: string;
    facultyId?: string;
    studentId?: string;
    isPublic?: string; // "true" or "false"
    grantInStatus?:GrantInStatus;
    applicationDateFrom?: string;
    applicationDateTo?: string;
    grantDateFrom?: string;
    grantDateTo?: string;
    projectDurationFrom?: string;
    projectDurationTo?: string;
    projectDuration?: string;
    grantedAmountMin?: string;
    grantedAmountMax?: string;
    usedAmountMin?: string;
    usedAmountMax?: string;
    
}


export async function GET(req: NextRequest) {
  try {
    const session = await auth();
    if (session?.user?.role === 'EDITOR') return new Response(null, { status: 403 })
    if (!session?.user?.id) {
      return NextResponse.json(
        { message: "Unauthorized. Please login." },
        { status: 401 },
      );
    }

    const userId = session.user.id;
    const userRole = session.user.role;
    const { searchParams } = new URL(req.url);

    const queryParams: GrantInGETQueryParams = {
      projectCode: searchParams.get("projectCode") ?? undefined,
      facultyId: searchParams.get("facultyId") ?? undefined,
      studentId: searchParams.get("studentId") ?? undefined,
      isPublic: searchParams.get("isPublic") ?? undefined,
      grantInStatus: searchParams.get("grantInStatus") as GrantInStatus || undefined,
      applicationDateFrom: searchParams.get("applicationDateFrom") ?? undefined,
      applicationDateTo: searchParams.get("applicationDateTo") ?? undefined,
      grantDateFrom: searchParams.get("grantDateFrom") ?? undefined,
      grantDateTo: searchParams.get("grantDateTo") ?? undefined,
      projectDurationFrom: searchParams.get("projectDurationFrom") ?? undefined,
      projectDurationTo: searchParams.get("projectDurationTo") ?? undefined,
      projectDuration: searchParams.get("projectDuration") ?? undefined,
      grantedAmountMin: searchParams.get("grantedAmountMin") ?? undefined,
      grantedAmountMax: searchParams.get("grantedAmountMax") ?? undefined,
      usedAmountMin: searchParams.get("usedAmountMin") ?? undefined,
      usedAmountMax: searchParams.get("usedAmountMax") ?? undefined,
    };
    const whereClause: any = { AND: [grantScope(userId, userRole, true)] };
    if (queryParams.projectCode) {
      whereClause.projectCode = {
        contains: queryParams.projectCode,
        mode: "insensitive",
      };
    }
    if (queryParams.facultyId) {
      whereClause.facultyAuthors = {
        some: {
          userId: queryParams.facultyId,
        },
      };
    }
    if (queryParams.studentId) {
      whereClause.studentAuthors = {
        some: {
          userId: queryParams.studentId,
        },
      };
    }
    if (queryParams.isPublic) {
      whereClause.isPublic = queryParams.isPublic === "true";
    }
    if (queryParams.grantInStatus) {
      whereClause.grantInStatus = queryParams.grantInStatus;
    }
    if (queryParams.applicationDateFrom || queryParams.applicationDateTo) {
      whereClause.applicationDate = {
        ...(queryParams.applicationDateFrom && { gte: new Date(queryParams.applicationDateFrom) }),
        ...(queryParams.applicationDateTo   && { lte: new Date(queryParams.applicationDateTo)   }),
      }
    }
    if (queryParams.grantDateFrom || queryParams.grantDateTo) {
      whereClause.grantDate = {
        ...(queryParams.grantDateFrom && { gte: new Date(queryParams.grantDateFrom) }),
        ...(queryParams.grantDateTo   && { lte: new Date(queryParams.grantDateTo)   }),
      }
    }
    if (queryParams.projectDuration) {
      whereClause.durationOfProject = queryParams.projectDuration
    } else if (queryParams.projectDurationFrom || queryParams.projectDurationTo) {
      whereClause.durationOfProject = {
        ...(queryParams.projectDurationFrom && { gte: queryParams.projectDurationFrom }),
        ...(queryParams.projectDurationTo   && { lte: queryParams.projectDurationTo   }),
      }
    }
    if (queryParams.grantedAmountMin || queryParams.grantedAmountMax) {
      whereClause.amountGranted = {
        ...(queryParams.grantedAmountMin && { gte: parseFloat(queryParams.grantedAmountMin) }),
        ...(queryParams.grantedAmountMax && { lte: parseFloat(queryParams.grantedAmountMax) }),
      }
    }
    if (queryParams.usedAmountMin || queryParams.usedAmountMax) {
      whereClause.usedAmount = {
        ...(queryParams.usedAmountMin && { gte: parseFloat(queryParams.usedAmountMin) }),
        ...(queryParams.usedAmountMax && { lte: parseFloat(queryParams.usedAmountMax) }),
      }
    }


    if (userRole === UserRole.EDITOR) {
      const grants = await prisma.grantIn.findMany({ where: whereClause, select: { id: true, projectCode: true, grantInStatus: true, isPublic: true } })
      return NextResponse.json({ grants })
    }
    const grants = await prisma.grantIn.findMany({
      where: whereClause,
      include: {
        facultyAuthors: {
          include: {
            user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } },
          },
        },
        studentAuthors: {
          include: {
            user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } },
          },
        },
        bills: { where: billScope(userId, userRole),
          include: {
            user: { select: { id: true, name: true, email: true, image: true, department: true, role: true } },
          },
          orderBy: {
            createdAt: "desc",
          },
        },
      },
    });

    return NextResponse.json({ grants: grants.map(grant => ({ ...grant, bills: grant.bills.filter(b => userRole !== UserRole.STUDENT || !b.isMasterPdf).map(b => ({ ...b, fileUrl: grantFileUrl(grant.id, b.fileId) })) })) }, { status: 200 });




  } catch (error) {
    console.error("GrantIn GET Error:", error);

    return NextResponse.json(
      { message: "Internal Server Error" },
      { status: 500 },
    );
  }
}



export async function DELETE(req: NextRequest) {
  return changeGrantArchive(req, (req.nextUrl.searchParams.get('grantIds') ?? '').split(',').filter(Boolean))
}
