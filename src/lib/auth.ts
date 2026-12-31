import { UserRole } from "@/generated/client/enums";
import { NextRequest } from "next/server";

import type { JWTPayload } from "@/types";

import { prisma } from "@/lib/db";
import { getCurrentUserFromRequest } from "./jwt";
import { getUserPermissionsForAed } from "@/lib/organization-permissions";

export class AuthError extends Error {
  constructor(
    message: string,
    public readonly statusCode: number = 401
  ) {
    super(message);
    this.name = "AuthError";
  }
}

/**
 * Get the current user from the request without requiring authentication.
 * Returns null if not authenticated — suitable for optional auth checks.
 *
 * Role and active state are read from the database on each request.
 */
export async function getUserFromRequest(request: NextRequest): Promise<JWTPayload | null> {
  const session = await getCurrentUserFromRequest(request);
  if (!session) return null;

  const account = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { role: true, is_active: true },
  });
  return account?.is_active ? { ...session, role: account.role } : null;
}

/**
 * Require the user to be authenticated. Throws AuthError if not.
 */
export async function requireAuth(request: NextRequest): Promise<JWTPayload> {
  const user = await getUserFromRequest(request);
  if (!user) {
    throw new AuthError("No autenticado");
  }
  return user;
}

/**
 * Require the user to have a specific role. Throws AuthError if not.
 */
export async function requireRole(
  request: NextRequest,
  allowedRoles: UserRole[]
): Promise<JWTPayload> {
  const user = await requireAuth(request);
  if (!allowedRoles.includes(user.role)) {
    throw new AuthError("No tienes permisos para esta acción", 403);
  }
  return user;
}

/**
 * Require the user to be an admin. Throws AuthError if not.
 */
export async function requireAdmin(request: NextRequest): Promise<JWTPayload> {
  return requireRole(request, [UserRole.ADMIN]);
}

type AedPermission = "can_view" | "can_view_internal" | "can_edit" | "can_verify" | "can_approve";

interface AedAuthResult {
  user: JWTPayload;
  isGlobalAdmin: boolean;
  permissions: Record<AedPermission, boolean>;
}

/**
 * Require global ADMIN role OR organization-level permission for a specific AED.
 *
 * - Global ADMINs pass immediately (no extra DB queries).
 * - Non-admins: checks org-level permissions via getUserPermissionsForAed (2 DB queries)
 *   and verifies the requested permission.
 * - Returns { user, isGlobalAdmin, permissions } so handlers can differentiate behavior
 *   (e.g. restrict fields for org editors vs global admins in the future).
 */
export async function requireAdminOrAedPermission(
  request: NextRequest,
  aedId: string,
  requiredPermission: AedPermission
): Promise<AedAuthResult> {
  const user = await requireAuth(request);

  // Global admin: full access, skip DB queries
  if (user.role === UserRole.ADMIN) {
    return {
      user,
      isGlobalAdmin: true,
      permissions: {
        can_view: true,
        can_view_internal: true,
        can_edit: true,
        can_verify: true,
        can_approve: true,
      },
    };
  }

  // Check org-level permissions for this specific AED
  const permissions = await getUserPermissionsForAed(user.userId, aedId);
  if (!permissions[requiredPermission]) {
    throw new AuthError("No tienes permisos para esta acción", 403);
  }

  return { user, isGlobalAdmin: false, permissions };
}

/**
 * Require access to one import job: global ADMIN, a member with can_edit in its
 * organization or, if it has none, whoever created it. Anyone else gets a 404.
 */
export async function requireImportJobAccess(
  request: NextRequest,
  jobId: string
): Promise<JWTPayload> {
  const user = await requireAuth(request);
  if (user.role === UserRole.ADMIN) return user;

  const job = await prisma.batchJob.findUnique({
    where: { id: jobId },
    select: { created_by: true, organization_id: true },
  });
  if (job && !job.organization_id && job.created_by === user.userId) return user;

  const membership =
    job?.organization_id &&
    (await prisma.organizationMember.findFirst({
      where: { organization_id: job.organization_id, user_id: user.userId, can_edit: true },
      select: { id: true },
    }));
  if (!membership) {
    throw new AuthError("Batch de importación no encontrado", 404);
  }
  return user;
}

/**
 * Require someone who can import: global ADMIN or can_edit in any organization.
 * For the steps before the organization is known (preview, validation).
 */
export async function requireAnyImportPermission(request: NextRequest): Promise<JWTPayload> {
  const user = await requireAuth(request);
  if (user.role === UserRole.ADMIN) return user;

  const membership = await prisma.organizationMember.findFirst({
    where: { user_id: user.userId, can_edit: true },
    select: { id: true },
  });
  if (!membership) {
    throw new AuthError("No tienes permisos para importar", 403);
  }
  return user;
}

export interface ImportAuthResult {
  user: JWTPayload;
  isGlobalAdmin: boolean;
  /** null for global admin imports without org context */
  organizationId: string | null;
}

/**
 * Require import permission: global ADMIN or org member with can_edit.
 *
 * - Global ADMINs pass immediately. organizationId is optional for them.
 * - Non-admins MUST provide organizationId and belong to that org with can_edit=true.
 * - Returns { user, isGlobalAdmin, organizationId } for downstream use.
 */
export async function requireImportPermission(
  request: NextRequest,
  organizationId?: string | null
): Promise<ImportAuthResult> {
  const user = await requireAuth(request);

  if (user.role === UserRole.ADMIN) {
    return {
      user,
      isGlobalAdmin: true,
      organizationId: organizationId || null,
    };
  }

  // Non-admin: organizationId is required
  if (!organizationId) {
    throw new AuthError("Debes seleccionar una organización para importar", 400);
  }

  // Verify user belongs to this org with can_edit permission
  const membership = await prisma.organizationMember.findUnique({
    where: {
      organization_id_user_id: {
        organization_id: organizationId,
        user_id: user.userId,
      },
    },
    select: { can_edit: true },
  });

  if (!membership || !membership.can_edit) {
    throw new AuthError("No tienes permisos de edición en esta organización", 403);
  }

  return {
    user,
    isGlobalAdmin: false,
    organizationId,
  };
}
