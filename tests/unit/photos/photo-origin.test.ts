// @vitest-environment node
import { NextRequest } from "next/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as duplicates } from "@/app/api/verify/duplicates/[id]/route";
import { PATCH as adminPatch } from "@/app/api/admin/deas/[id]/route";
import { POST as createAed } from "@/app/api/aeds/route";
import { PATCH as patchAed } from "@/app/api/aeds/[id]/route";
import { downloadImage } from "@/lib/imageProcessing";
import { safeDownload } from "@/lib/safe-download";

const db = vi.hoisted(() => ({
  aed: { findUnique: vi.fn(), findMany: vi.fn() },
  $transaction: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/safe-download", () => ({ safeDownload: vi.fn() }));
vi.mock("@/lib/auth", () => {
  class AuthError extends Error {
    statusCode = 400;
  }
  const admin = { userId: "u", email: "a@example.invalid", role: "ADMIN" };
  const session = async () => ({ user: admin, isGlobalAdmin: false, permissions: {} });
  return {
    AuthError,
    getUserFromRequest: async () => null,
    requireAuth: async () => admin,
    requireAdminOrAedPermission: session,
  };
});
vi.mock("@/lib/organization-permissions", () => ({
  getUserPermissionsForAed: async () => ({ can_view_internal: false }),
  canUserEditAed: async () => false,
}));

const OWN = "https://deatest.s3.eu-west-1.amazonaws.com";
const FOREIGN = [
  "https://example.com/foto.jpg",
  `${OWN}.example.com/dea-community/foto.jpg`,
  "https://user@deatest.s3.eu-west-1.amazonaws.com/dea-community/foto.jpg",
  "http://deatest.s3.eu-west-1.amazonaws.com/dea-community/foto.jpg",
];

beforeAll(() => {
  process.env.AWS_S3_BUCKET_NAME = "deatest";
  process.env.AWS_REGION = "eu-west-1";
  delete process.env.CDN_BASE_URL;
});
beforeEach(() => {
  vi.clearAllMocks();
  db.aed.findUnique.mockResolvedValue({ id: "d1", images: [], status: "PUBLISHED" });
});
afterEach(() => vi.unstubAllGlobals());

// Each request from its own address: the creation of AEDs is rate limited
let visitor = 0;
const request = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/x", {
    method,
    headers: { "Content-Type": "application/json", "x-forwarded-for": `visitor-${++visitor}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const params = { params: Promise.resolve({ id: "d1" }) };

describe("photo addresses accepted by the API", () => {
  it.each([
    ...FOREIGN,
    `${OWN}/otra-carpeta/foto.jpg`,
    `${OWN}/dea-community/../otra/foto.jpg`,
    `${OWN}/dea-community/foto.jpg?x=1`,
  ])("does not create an AED with %s", async (original_url) => {
    const response = await createAed(
      request("POST", { name: "Sitio", images: [{ original_url, type: "FRONT" }] })
    );
    expect(response.status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it.each(FOREIGN)("does not add %s to an existing AED", async (url) => {
    const addImages = [{ original_url: url, type: "FRONT", order: 1 }];
    expect((await patchAed(request("PATCH", { addImages }), params)).status).toBe(400);
    const admin = [{ url, type: "FRONT", order: 1 }];
    expect((await adminPatch(request("PATCH", { addImages: admin }), params)).status).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});

describe("server-side downloads", () => {
  const ok = () => vi.fn(async () => new globalThis.Response("x"));

  it("reads our own storage", async () => {
    const fetch = ok();
    vi.stubGlobal("fetch", fetch);
    await downloadImage(`${OWN}/d1/a.jpg`);
    expect(fetch).toHaveBeenCalledWith(`${OWN}/d1/a.jpg`, { redirect: "error" });
  });

  it("does not go to other addresses unless the AED was imported", async () => {
    const fetch = ok();
    vi.stubGlobal("fetch", fetch);
    await expect(downloadImage("https://example.com/foto.jpg")).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
    expect(safeDownload).not.toHaveBeenCalled();
  });

  it("reads the photos of imported AEDs through the protected download", async () => {
    vi.mocked(safeDownload).mockResolvedValue({
      status: 200,
      contentType: "image/jpeg",
      buffer: Buffer.from("x"),
    });
    await downloadImage("https://example.com/foto.jpg", { allowExternal: true });
    expect(safeDownload).toHaveBeenCalledWith("https://example.com/foto.jpg");
  });
});

describe("duplicate comparison without permission on the other AED", () => {
  it("returns only verified photos, in their processed version", async () => {
    const image = (id: string, is_verified: boolean, processed_url: string | null) => ({
      id,
      type: "FRONT",
      order: 1,
      original_url: `${OWN}/sin-procesar-${id}.jpg`,
      processed_url,
      thumbnail_url: null,
      is_verified,
    });
    db.aed.findUnique.mockResolvedValue({
      id: "d1",
      requires_attention: true,
      internal_notes: [{ type: "duplicate", text: 'Similar a "Sitio" en "Calle"' }],
    });
    db.aed.findMany.mockResolvedValue([
      {
        id: "d2",
        name: "Sitio",
        status: "PUBLISHED",
        publication_mode: "FULL",
        location: { street_name: "Calle" },
        schedule: null,
        responsible: null,
        images: [
          image("pendiente", false, null),
          image("sinproceso", true, null),
          image("verificada", true, `${OWN}/d2/v.jpg`),
        ],
      },
    ]);

    const body = await (await duplicates(request("GET"), params)).json();

    expect(body.candidateAed.images.map((i: { id: string }) => i.id)).toEqual(["verificada"]);
    expect(JSON.stringify(body.candidateAed)).not.toContain("sin-procesar");
  });
});
