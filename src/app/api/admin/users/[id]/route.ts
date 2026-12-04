import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  isAdminOrHigher,
  canManageUser,
  canAssignRole,
  type UserRoleString,
} from "@/lib/auth/permissions";
import { AuditActions, writeAuditLog } from "@/lib/audit";
import { getClientIp } from "@/lib/auth/guard";

// Helper: require ADMIN or higher — returns 401 when unauthenticated, 403 when insufficient role
async function requireAdminOrHigher() {
  const session = await auth();
  if (!session?.user?.id) return { session: null, status: 401 as const };
  if (!isAdminOrHigher(session.user.role)) return { session: null, status: 403 as const };
  return { session, status: 200 as const };
}

// GET /api/admin/users/[id] — fetch single user details
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { session, status } = await requireAdminOrHigher();
    if (!session) {
      return NextResponse.json(
        { error: status === 401 ? "Unauthorized" : "Forbidden — ADMIN access required" },
        { status }
      );
    }

    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });

    const user = await prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        image: true,
        department: true,
        phone: true,
        bio: true,
        profileCompleted: true,
        emailVerified: true,
        accounts: {
          select: {
            provider: true,
            type: true,
          },
        },
      },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: user });
  } catch (error) {
    console.error("Error fetching user:", error);
    return NextResponse.json(
      { error: "Failed to fetch user" },
      { status: 500 }
    );
  }
}

// PATCH /api/admin/users/[id] — update profile fields OR assign role
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { session, status } = await requireAdminOrHigher();
    if (!session) {
      return NextResponse.json(
        { error: status === 401 ? "Unauthorized" : "Forbidden — ADMIN access required" },
        { status }
      );
    }

    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        (body.newRole !== undefined && (typeof body.newRole !== "string" || !["STUDENT","FACULTY","EDITOR","ADMIN","SUPERADMIN"].includes(body.newRole.toUpperCase()))) ||
        (body.profileCompleted !== undefined && typeof body.profileCompleted !== "boolean") ||
        ["name","department","phone","bio","image"].some(key => body[key] != null && typeof body[key] !== "string")) {
      return NextResponse.json({ error: "Invalid user update" }, { status: 400 });
    }
    const ip = await getClientIp(req);

    // ── Role assignment path ──────────────────────────────────────────────
    if (body.newRole !== undefined) {
      const targetRole = (body.newRole as string).toUpperCase() as UserRoleString;

      // Users cannot change their own role
      if (session.user.id === id) {
        return NextResponse.json(
          { error: "You cannot change your own role" },
          { status: 403 }
        );
      }

      // Fetch target user to check their current role
      const targetUser = await prisma.user.findUnique({
        where: { id },
        select: { id: true, role: true, email: true },
      });

      if (!targetUser) {
        return NextResponse.json({ error: "User not found" }, { status: 404 });
      }

      // Check actor can manage the target user's current role
      if (!canManageUser(session.user.role, targetUser.role)) {
        return NextResponse.json(
          { error: "Insufficient permissions to manage this user" },
          { status: 403 }
        );
      }

      // Check actor can assign the target role
      if (!canAssignRole(session.user.role, targetRole)) {
        return NextResponse.json(
          { error: "Insufficient permissions to assign this role" },
          { status: 403 }
        );
      }

      const outcome = await prisma.$transaction(async tx => {
        const assignment = targetUser.email && await tx.specialUser.findUnique({ where: { email: targetUser.email } });
        if (assignment && !canManageUser(session.user.role, assignment.role)) {
          return NextResponse.json({ error: "Protected role assignment" }, { status: 403 });
        }
        const row = await tx.user.update({
          where: { id, role: targetUser.role }, data: { role: targetRole },
          select: { id: true, name: true, email: true, role: true },
        });
        if (row.email) {
          await tx.specialUser.upsert({
            where: { email: row.email },
            create: { email: row.email, role: targetRole }, update: { role: targetRole },
          });
        }
        await tx.auditLog.create({ data: {
          actorId: session.user.id, actorEmail: session.user.email, actorRole: session.user.role,
          action: AuditActions.USER_ROLE_CHANGED, resourceType: "User", resourceId: id,
          oldValue: { role: targetUser.role, email: row.email },
          newValue: { role: targetRole, email: row.email }, ipAddress: ip,
        } });
        return NextResponse.json({ success: true, data: row });
      });

      return outcome;
    }

    // ── Profile fields update path ────────────────────────────────────────
    // Fetch target to check canManageUser
    const targetUserForProfile = await prisma.user.findUnique({
      where: { id },
      select: { role: true },
    });

    if (!targetUserForProfile) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (!canManageUser(session.user.role, targetUserForProfile.role)) {
      return NextResponse.json(
        { error: "Insufficient permissions to manage this user" },
        { status: 403 }
      );
    }

    // Whitelist only editable profile fields — email, password, role NOT included here
    const { name, department, phone, bio, image, profileCompleted } = body;

    const updateData: Record<string, unknown> = {};
    if (name !== undefined) updateData.name = name;
    if (department !== undefined) updateData.department = department;
    if (phone !== undefined) updateData.phone = phone;
    if (bio !== undefined) updateData.bio = bio;
    if (image !== undefined) updateData.image = image;
    if (profileCompleted !== undefined) updateData.profileCompleted = Boolean(profileCompleted);

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { error: "No valid fields to update" },
        { status: 400 }
      );
    }

    const user = await prisma.user.update({
      where: { id, role: targetUserForProfile.role },
      data: updateData,
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        image: true,
        department: true,
        phone: true,
        bio: true,
        profileCompleted: true,
        emailVerified: true,
      },
    });

    return NextResponse.json({ success: true, data: user });
  } catch (error: unknown) {
    if (error && typeof error === "object" && "code" in error && error.code === "P2034") {
      return NextResponse.json({ error: "Concurrent change. Refresh and retry." }, { status: 409 });
    }
    console.error("Error updating user:", error);
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code: string }).code === "P2025"
    ) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    return NextResponse.json(
      { error: "Failed to update user" },
      { status: 500 }
    );
  }
}

// DELETE /api/admin/users/[id] — delete user
export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { session, status } = await requireAdminOrHigher();
    if (!session) {
      return NextResponse.json(
        { error: status === 401 ? "Unauthorized" : "Forbidden — ADMIN access required" },
        { status }
      );
    }
    const ip = await getClientIp(req);

    const { id } = await params;
    if (!/^[a-f0-9]{24}$/i.test(id)) return NextResponse.json({ error: "Invalid user ID" }, { status: 400 });

    // Prevent self-deletion
    if (session.user.id === id) {
      return NextResponse.json(
        { error: "You cannot delete your own account" },
        { status: 400 }
      );
    }

    // Check target user's role — ADMIN cannot delete SUPERADMIN
    const targetUser = await prisma.user.findUnique({
      where: { id },
      select: { role: true },
    });

    if (!targetUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (!canManageUser(session.user.role, targetUser.role)) {
      return NextResponse.json(
        { error: "Insufficient permissions to delete this user" },
        { status: 403 }
      );
    }

    await prisma.user.delete({ where: { id, role: targetUser.role } });

    // Audit deleted user (fire-and-forget — deletion already succeeded)
    writeAuditLog({
      actorId:      session.user.id,
      actorEmail:   session.user.email,
      actorRole:    session.user.role,
      action:       AuditActions.USER_DELETED,
      resourceType: "User",
      resourceId:   id,
      oldValue:     { role: targetUser.role },
      ipAddress:    ip,
    }).catch(() => {});

    return NextResponse.json({
      success: true,
      message: "User deleted successfully",
    });
  } catch (error: unknown) {
    console.error("Error deleting user:", error);
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code: string }).code === "P2025"
    ) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }
    return NextResponse.json(
      { error: "Failed to delete user" },
      { status: 500 }
    );
  }
}
