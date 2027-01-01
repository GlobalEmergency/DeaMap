// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { POST as processImage } from "@/app/api/admin/deas/[id]/process-image/route";
import { POST as complete } from "@/app/api/verify/[id]/complete/route";
import { safeDownload } from "@/lib/safe-download";

const db = vi.hoisted(() => ({
  aed: { findUnique: vi.fn() },
  aedValidation: { findFirst: vi.fn() },
  $transaction: vi.fn(async () => ({ id: "v" })),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/safe-download", async (original) => {
  const real = await original<typeof import("@/lib/safe-download")>();
  return { ...real, safeDownload: vi.fn(real.safeDownload) };
});
vi.mock("@/lib/cache-invalidation", () => ({ invalidateAedCaches: () => undefined }));
vi.mock("@/lib/auth", () => {
  class AuthError extends Error {
    statusCode = 400;
  }
  const admin = { userId: "u", role: "ADMIN" };
  return {
    AuthError,
    requireAuth: async () => admin,
    requireAdminOrAedPermission: async () => ({ user: admin }),
  };
});

beforeAll(() => {
  process.env.AWS_S3_BUCKET_NAME = "deatest";
});
beforeEach(() => vi.clearAllMocks());

const params = { params: Promise.resolve({ id: "d1" }) };
const post = (body?: unknown) =>
  new NextRequest("http://localhost/x", { method: "POST", body: JSON.stringify(body ?? {}) });

async function verify(source_origin: string, urls: (string | null)[]) {
  const images = urls.map((original_url, i) => ({ id: `i${i}`, original_url }));
  db.aedValidation.findFirst.mockResolvedValue({
    id: "v",
    aed: { source_origin, status: "PUBLISHED", images },
    data: { processed_images: images.map((image) => ({ image_id: image.id })) },
  });
  const response = await complete(post(), params);
  return { status: response.status, body: await response.json() };
}

describe("external photos when completing a verification", () => {
  const external = "https://127.0.0.1/foto.jpg";

  it.each(["LEGACY_MIGRATION", "CSV_IMPORT", "EXTERNAL_API", "HEALTH_API"])(
    "are downloaded for %s",
    async (origin) => {
      await verify(origin, [external]);
      expect(safeDownload).toHaveBeenCalledWith(external);
    }
  );

  it.each([
    "WEB_FORM",
    "ADMIN_FORM",
    "EXCEL_IMPORT",
    "MANUAL_UPDATE",
    "CITIZEN_REPORT",
    "FIELD_VERIFICATION",
  ])("are not downloaded for %s", async (origin) => {
    const { status, body } = await verify(origin, [external]);
    expect(safeDownload).not.toHaveBeenCalled();
    expect([status, body.warnings.length]).toEqual([200, 1]);
  });
});

describe("photos without an address", () => {
  it.each(["LEGACY_MIGRATION", "WEB_FORM"])(
    "only add a warning when verifying (%s)",
    async (origin) => {
      const { status, body } = await verify(origin, ["", null]);
      expect([status, body.warnings.length]).toEqual([200, 2]);
    }
  );

  it.each(["", null])("cannot be reprocessed, and it says why (%s)", async (original_url) => {
    db.aed.findUnique.mockResolvedValue({
      id: "d1",
      source_origin: "LEGACY_MIGRATION",
      images: [{ id: "i0", original_url }],
    });
    const response = await processImage(post({ imageId: "i0", type: "FRONT" }), params);
    expect(response.status).toBe(422);
    expect((await response.json()).error).toContain("no tiene fichero");
  });
});
