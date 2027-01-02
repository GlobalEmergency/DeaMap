import { NextRequest, NextResponse } from "next/server";

import { AuthError, getUserFromRequest, requireAuth } from "@/lib/auth";
import { apiError } from "@/lib/api-error";
import { getUserPermissionsForAed } from "@/lib/organization-permissions";
import { prisma } from "@/lib/db";
import { isOwnStorageUrl } from "@/lib/photo-origin";
import { toPublicAedRecord } from "@/lib/public-aed-record";
import { validateStatusTransition } from "@/lib/aed-status";
import { recordStatusChange } from "@/lib/audit";
import { invalidateAedCaches } from "@/lib/cache-invalidation";

interface AedImageInput {
  type: string;
  original_url: string;
  order: number;
}

/**
 * GET /api/aeds/[id]
 * Get a single AED by ID with all relationships
 * Applies publication_mode filtering for non-authenticated users
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    // Auth is optional: only admins, the owner and members of an assigned
    // organization get the unfiltered record.
    const user = await getUserFromRequest(request);
    const canSeeInternalData =
      user !== null &&
      (user.role === "ADMIN" ||
        (await getUserPermissionsForAed(user.userId, id)).can_view_internal);

    const aed = await prisma.aed.findUnique({
      where: { id },
      include: {
        location: true,
        responsible: true,
        schedule: true,
        devices: {
          where: { is_current: true },
          take: 1,
        },
        images: {
          where: {
            is_verified: true,
          },
          orderBy: {
            order: "asc",
          },
        },
        access_points: {
          include: {
            images: {
              where: { is_verified: true },
              select: {
                id: true,
                type: true,
                original_url: true,
                thumbnail_url: true,
                order: true,
              },
              orderBy: { order: "asc" },
            },
          },
          orderBy: [{ is_primary: "desc" }, { created_at: "asc" }],
        },
      },
    });

    if (!aed) {
      return NextResponse.json(
        {
          success: false,
          error: "AED not found",
          message: `No AED found with ID: ${id}`,
        },
        { status: 404 }
      );
    }

    if (canSeeInternalData) {
      return NextResponse.json({
        success: true,
        data: { ...aed, sync_content_hash: null },
      });
    }

    // Everyone else gets the record filtered by publication_mode
    const filteredAed = aed.status === "PUBLISHED" ? toPublicAedRecord(aed) : null;

    if (!filteredAed) {
      return NextResponse.json(
        {
          success: false,
          error: "AED not publicly available",
          message: "This AED is not available for public viewing",
        },
        { status: 403 }
      );
    }

    return NextResponse.json({
      success: true,
      // The country is needed to offer the emergency number, whatever the publication mode
      data: {
        ...filteredAed,
        country_code: aed.country_code,
        last_verified_at: aed.last_verified_at,
      },
      publication_mode: aed.publication_mode,
    });
  } catch (error) {
    console.error("Error fetching AED:", error);
    return NextResponse.json(
      {
        success: false,
        error: "Failed to fetch AED",
        message: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(request);

    const { id } = await params;
    const body = await request.json();

    // Extraer deleteImageIds, addImages y rejection_reason del body
    const { deleteImageIds, addImages, rejection_reason, ...updateFields } = body;
    if (addImages?.some((img: AedImageInput) => !isOwnStorageUrl(img.original_url))) {
      throw new AuthError("Dirección de foto no permitida", 400);
    }

    let canVerify = true;
    if (user.role !== "ADMIN") {
      const permissions = await getUserPermissionsForAed(user.userId, id);
      canVerify = permissions.can_verify;
      const onlyVisibility = Object.keys(body).every((key) =>
        ["status", "status_metadata", "rejection_reason", "publication_mode"].includes(key)
      );
      // Verifying covers photos and status, not the data of the AED
      const onlyVerification = Object.keys(body).every((key) =>
        ["status", "status_metadata", "rejection_reason", "deleteImageIds", "addImages"].includes(
          key
        )
      );
      const canModify =
        permissions.can_edit ||
        (permissions.can_verify && onlyVerification) ||
        (permissions.can_approve && onlyVisibility);
      if (!canModify) {
        throw new AuthError("No tienes permisos para modificar este DEA", 403);
      }
      // Verifying alone can reject; publishing goes through the verification
      // itself, and any other change of status needs can_approve
      const canChangeStatus =
        permissions.can_approve || (permissions.can_verify && updateFields.status === "REJECTED");
      if ("status" in updateFields && !canChangeStatus) {
        throw new AuthError("No tienes permisos para cambiar el estado de este DEA", 403);
      }
      if ("publication_mode" in updateFields && !permissions.can_approve) {
        throw new AuthError("No tienes permisos para cambiar la publicación de este DEA", 403);
      }
    }

    // Verificar si hay cambio de estado
    const currentAed = await prisma.aed.findUnique({
      where: { id },
      select: { status: true, last_verified_at: true },
    });

    if (!currentAed) {
      return NextResponse.json({ error: "DEA no encontrado" }, { status: 404 });
    }

    const hasStatusChange = updateFields.status && updateFields.status !== currentAed.status;

    // Validar transición de estado usando el state machine
    if (hasStatusChange) {
      try {
        validateStatusTransition(currentAed.status, updateFields.status);
      } catch (error) {
        return NextResponse.json(
          { error: error instanceof Error ? error.message : "Transición de estado inválida" },
          { status: 400 }
        );
      }
    }
    const hasImageChanges =
      (deleteImageIds && deleteImageIds.length > 0) || (addImages && addImages.length > 0);
    // Only photos of this AED count as a change
    const refreshesVerification =
      canVerify &&
      currentAed.last_verified_at !== null &&
      hasImageChanges &&
      (addImages?.length > 0 ||
        (await prisma.aedImage.count({ where: { aed_id: id, id: { in: deleteImageIds } } })) > 0);

    // Allowlist of fields non-admin users can update
    const allowedFields = [
      "name",
      "establishment_type",
      "status",
      "description",
      "accessibility",
      "indoor",
      "floor_info",
      "access_info",
      "phone",
      "notes",
      "publication_mode",
    ] as const;
    const updateData: Record<string, unknown> = {
      updated_by: user.userId,
      updated_at: new Date(),
    };
    for (const field of allowedFields) {
      if (field in updateFields) {
        updateData[field] = updateFields[field];
      }
    }

    // Si cambia a PUBLISHED, establecer published_at
    if (
      hasStatusChange &&
      body.status === "PUBLISHED" &&
      !currentAed.status.includes("PUBLISHED")
    ) {
      updateData.published_at = new Date();
    }

    // When images change on an already-verified DEA, refresh the verification date
    if (refreshesVerification) {
      updateData.last_verified_at = new Date();
      updateData.verification_method = "photo_verification";
    }

    // Usar transacción si hay cambio de estado o cambio de imágenes
    if (hasStatusChange || hasImageChanges) {
      const result = await prisma.$transaction(async (tx) => {
        // Eliminar imágenes si se especificaron
        if (deleteImageIds && deleteImageIds.length > 0) {
          await tx.aedImage.deleteMany({
            where: {
              id: { in: deleteImageIds },
              aed_id: id,
            },
          });
        }

        // Agregar nuevas imágenes si se especificaron
        if (addImages && addImages.length > 0) {
          // Validar que todas las imágenes tengan tipo asignado
          const imagesWithoutType = addImages.filter((img: AedImageInput) => !img.type);
          if (imagesWithoutType.length > 0) {
            throw new Error(
              "Todas las imágenes deben tener un tipo asignado. Por favor, selecciona el tipo para cada imagen."
            );
          }

          // Validar que los tipos sean válidos según el enum
          const validTypes = ["FRONT", "LOCATION", "ACCESS", "SIGNAGE", "CONTEXT", "PLATE"];
          const invalidImages = addImages.filter(
            (img: AedImageInput) => !validTypes.includes(img.type)
          );
          if (invalidImages.length > 0) {
            throw new Error(
              `Tipo de imagen inválido. Los tipos válidos son: ${validTypes.join(", ")}`
            );
          }

          await tx.aedImage.createMany({
            data: addImages.map((img: AedImageInput) => ({
              aed_id: id,
              original_url: img.original_url,
              type: img.type,
              order: img.order,
              created_at: new Date(),
            })),
          });
        }

        // Actualizar el AED si hay cambios en los campos
        const updatedAed = await tx.aed.update({
          where: { id },
          data: updateData,
          include: {
            images: {
              orderBy: { order: "asc" },
            },
            location: true,
            responsible: true,
          },
        });

        // Registrar cambio de estado en el historial si aplica
        if (hasStatusChange) {
          await recordStatusChange(tx, {
            aedId: id,
            previousStatus: currentAed.status,
            newStatus: updateFields.status,
            reason: updateFields.status_metadata?.reason || rejection_reason || "Status change",
            notes: updateFields.status_metadata?.details,
            modifiedBy: user.userId,
          });
        }

        return updatedAed;
      });

      invalidateAedCaches(id);

      return NextResponse.json({ ...result, sync_content_hash: null });
    }

    // Si no hay cambios especiales, actualizar directamente
    const updatedAed = await prisma.aed.update({
      where: { id },
      data: updateData,
      include: {
        images: {
          orderBy: { order: "asc" },
        },
        location: true,
        responsible: true,
      },
    });

    invalidateAedCaches(id);

    return NextResponse.json({ ...updatedAed, sync_content_hash: null });
  } catch (error) {
    if (error instanceof AuthError) {
      return apiError(error.message, error.statusCode);
    }
    console.error("Error updating AED:", error);
    return NextResponse.json({ error: "Error al actualizar DEA" }, { status: 500 });
  }
}
