// @vitest-environment node
/**
 * Permissions by role, against a real database with made-up data.
 *
 * Needs an EMPTY, disposable PostGIS database with the migrations applied:
 *   PERMISSIONS_TEST_DATABASE_URL=postgresql://... npx vitest run tests/integration/permissions
 * Skipped otherwise. It refuses to run against anything that is not localhost.
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "fs";
import os from "os";
import path from "path";

import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const DB_URL = process.env.PERMISSIONS_TEST_DATABASE_URL;
if (DB_URL && !["127.0.0.1", "localhost"].includes(new URL(DB_URL).hostname)) {
  throw new Error("PERMISSIONS_TEST_DATABASE_URL must point to a local disposable database");
}

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined }));

type Role =
  | "anonymous"
  | "stranger"
  | "owner"
  | "verifier"
  | "editor"
  | "approver"
  | "otherTown"
  | "admin";

const ids = {
  stranger: "00000000-0000-4000-8000-000000000001",
  owner: "00000000-0000-4000-8000-000000000002",
  verifier: "00000000-0000-4000-8000-000000000003",
  editor: "00000000-0000-4000-8000-000000000004",
  approver: "00000000-0000-4000-8000-000000000005",
  otherTown: "00000000-0000-4000-8000-000000000006",
  admin: "00000000-0000-4000-8000-000000000007",
  town: "00000000-0000-4000-8000-0000000000a1",
  town2: "00000000-0000-4000-8000-0000000000a2",
  aed: "00000000-0000-4000-8000-0000000000d1",
  fullAed: "00000000-0000-4000-8000-0000000000d2",
  draftAed: "00000000-0000-4000-8000-0000000000d3",
  job: "00000000-0000-4000-8000-0000000000e1",
};

const SECRETS = [
  "CODIGO-PUERTA-1234",
  "VIGILANTE-INVENTADO",
  "NOTA-INTERNA-INVENTADA",
  "600111111",
];
const EMERGENCY_PHONE = "600222222";
const CREDENTIALS = ["COOKIE-INVENTADA", "TOKEN-INVENTADO"];
const PRIVATE_CONTACT = ["responsable@example.invalid", "600000000"];

describe.skipIf(!DB_URL)("AED permissions", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any;
  const tokens: Partial<Record<Role, string>> = {};

  function request(
    role: Role,
    url: string,
    init: { method?: string; body?: unknown } = {}
  ): NextRequest {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (tokens[role]) headers.Authorization = `Bearer ${tokens[role]}`;
    return new NextRequest(`http://localhost${url}`, {
      method: init.method ?? "GET",
      headers,
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    });
  }

  /** Runs the middleware and then the handler, as in production. */
  async function call(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    handler: any,
    role: Role,
    url: string,
    init: { method?: string; body?: unknown; params?: Record<string, string> } = {}
  ): Promise<{ status: number; text: string }> {
    const { middleware } = await import("@/middleware");
    const gate = await middleware(request(role, url, init));
    if (gate.headers.get("x-middleware-next") !== "1") {
      return { status: gate.status, text: await gate.text() };
    }
    const response = await handler(request(role, url, init), {
      params: Promise.resolve(init.params ?? {}),
    });
    return { status: response.status, text: await response.text() };
  }

  const visibility = (id: string) =>
    prisma.aed.findUnique({ where: { id }, select: { status: true, publication_mode: true } });

  async function createAed(id: string, name: string, data: Record<string, unknown>) {
    await prisma.aed.create({
      data: {
        id,
        name,
        code: `INVENTADO-${id.slice(-2)}`,
        latitude: 40.0001,
        longitude: -3.0001,
        internal_notes: [{ text: SECRETS[2] }],
        source_details: SECRETS[2],
        devices: { create: { brand: "Marca", notes: SECRETS[2], serial_number: SECRETS[2] } },
        location: {
          create: {
            street_type: "Calle",
            street_name: "Inventada",
            street_number: "1",
            city_name: "Villaprueba",
          },
        },
        schedule: {
          create: { weekday_opening: "09:00", weekday_closing: "21:00" },
        },
        responsible: {
          create: {
            name: "Responsable Inventado",
            email: PRIVATE_CONTACT[0],
            phone: PRIVATE_CONTACT[1],
            notes: [{ text: SECRETS[2] }],
          },
        },
        access_points: {
          create: {
            latitude: 40.0001,
            longitude: -3.0001,
            type: "PEDESTRIAN",
            unlock_code: SECRETS[0],
            contact_name: SECRETS[1],
            contact_phone: SECRETS[3],
            emergency_phone: EMERGENCY_PHONE,
            created_by: ids.admin,
          },
        },
        ...data,
      },
    });
    // The geom column is normally kept by the application or a trigger
    await prisma.$executeRawUnsafe(
      `UPDATE aeds SET geom = ST_SetSRID(ST_MakePoint(longitude, latitude), 4326) WHERE id = '${id}'`
    );
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    process.env.JWT_SECRET = "only-for-tests-with-made-up-data-32chars";
    ({ prisma } = await import("@/lib/db"));
    const { createToken } = await import("@/lib/jwt");

    if ((await prisma.user.count()) > 0 || (await prisma.aed.count()) > 0) {
      throw new Error("The database is not empty: refusing to touch it");
    }

    const people: Role[] = [
      "stranger",
      "owner",
      "verifier",
      "editor",
      "approver",
      "otherTown",
      "admin",
    ];
    for (const role of people) {
      const id = ids[role as keyof typeof ids];
      const userRole = role === "admin" ? "ADMIN" : "USER";
      const email = `${role.toLowerCase()}@example.invalid`;
      await prisma.user.create({
        data: { id, email, name: role, password_hash: "x", role: userRole },
      });
      tokens[role] = await createToken({ userId: id, email, role: userRole });
    }
    for (const [id, name] of [
      [ids.town, "Ayuntamiento Inventado"],
      [ids.town2, "Otro Ayuntamiento"],
    ]) {
      await prisma.organization.create({ data: { id, name, type: "MUNICIPALITY" } });
    }
    const members: Array<[string, string, Record<string, boolean>]> = [
      [ids.town, ids.verifier, { can_verify: true }],
      [ids.town, ids.editor, { can_verify: false, can_edit: true }],
      [ids.town, ids.approver, { can_verify: false, can_approve: true }],
      [ids.town2, ids.otherTown, { can_verify: true, can_edit: true, can_approve: true }],
    ];
    for (const [organization_id, user_id, flags] of members) {
      await prisma.organizationMember.create({ data: { organization_id, user_id, ...flags } });
    }
  });

  beforeEach(async () => {
    await prisma.batchJob.deleteMany();
    await prisma.aed.deleteMany();
    const published = { status: "PUBLISHED", published_at: new Date() };
    await createAed(ids.aed, "Polideportivo Inventado", {
      ...published,
      publication_mode: "LOCATION_ONLY",
      owner_user_id: ids.owner,
    });
    await createAed(ids.fullAed, "Biblioteca Inventada", {
      ...published,
      publication_mode: "FULL",
    });
    await createAed(ids.draftAed, "Borrador</script><script>alert(1)</script>", {
      status: "PENDING_REVIEW",
      publication_mode: "LOCATION_ONLY",
    });
    await prisma.aedOrganizationAssignment.create({
      data: { aed_id: ids.aed, organization_id: ids.town, assignment_type: "CIVIL_PROTECTION" },
    });
    await prisma.batchJob.create({
      data: {
        id: ids.job,
        type: "AED_CSV_IMPORT",
        name: "Importación inventada",
        config: {},
        created_by: ids.admin,
        organization_id: ids.town,
      },
    });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  describe("someone who needs a defibrillator, without an account", () => {
    it.each([ids.aed, ids.fullAed])("sees where it is and its hours (%s)", async (id) => {
      const { GET } = await import("@/app/api/aeds/[id]/route");
      const res = await call(GET, "anonymous", `/api/aeds/${id}`, { params: { id } });
      expect(res.status).toBe(200);
      const { data } = JSON.parse(res.text);
      expect(data.latitude).toBeCloseTo(40.0001);
      expect(data.longitude).toBeCloseTo(-3.0001);
      expect(data.location.street_name).toBe("Inventada");
      expect(data.schedule.weekday_opening).toBe("09:00");
      expect(data.schedule.weekday_closing).toBe("21:00");
    });

    it("sees when it was last checked, and nothing if it never was", async () => {
      const { GET } = await import("@/app/api/aeds/[id]/route");
      const lastCheck = async () => {
        const res = await call(GET, "anonymous", `/api/aeds/${ids.aed}`, {
          params: { id: ids.aed },
        });
        return JSON.parse(res.text).data.last_verified_at;
      };
      expect(await lastCheck()).toBeNull();
      const checked = new Date("2026-03-20T10:00:00.000Z");
      await prisma.aed.update({ where: { id: ids.aed }, data: { last_verified_at: checked } });
      expect(await lastCheck()).toBe(checked.toISOString());
    });

    it("finds it in the nearby search, the map, the list and the public API", async () => {
      const nearby = await import("@/app/api/aeds/nearby/route");
      const bounds = await import("@/app/api/aeds/by-bounds/route");
      const list = await import("@/app/api/aeds/route");
      const v1Nearby = await import("@/app/api/v1/aeds/nearby/route");
      const v1 = await import("@/app/api/v1/aeds/[id]/route");
      const near = "?lat=40&lng=-3&radius=5";
      const box = "?minLat=39.9&maxLat=40.1&minLng=-3.1&maxLng=-2.9&zoom=18";
      const results = [
        await call(nearby.GET, "anonymous", `/api/aeds/nearby${near}`),
        await call(bounds.GET, "anonymous", `/api/aeds/by-bounds${box}`),
        await call(list.GET, "anonymous", "/api/aeds"),
        await call(v1Nearby.GET, "anonymous", `/api/v1/aeds/nearby${near}`),
        await call(v1.GET, "anonymous", `/api/v1/aeds/${ids.aed}`, { params: { id: ids.aed } }),
      ];
      for (const res of results) {
        expect(res.status).toBe(200);
        expect(res.text).toContain(ids.aed);
        expect(res.text).not.toContain(ids.draftAed);
        for (const secret of SECRETS) expect(res.text).not.toContain(secret);
      }
      expect(results[0].text).toContain("09:00");
      expect(results[4].text).toContain("09:00");
    });
  });

  describe("record by role", () => {
    it.each<Role>(["anonymous", "stranger", "otherTown"])(
      "%s gets the public record",
      async (role) => {
        const { GET } = await import("@/app/api/aeds/[id]/route");
        const res = await call(GET, role, `/api/aeds/${ids.aed}`, { params: { id: ids.aed } });
        expect(res.status).toBe(200);
        for (const secret of [...SECRETS, ...PRIVATE_CONTACT]) {
          expect(res.text).not.toContain(secret);
        }
        const full = await call(GET, role, `/api/aeds/${ids.fullAed}`, {
          params: { id: ids.fullAed },
        });
        expect(full.status).toBe(200);
        for (const secret of SECRETS) expect(full.text).not.toContain(secret);
        // FULL includes the person in charge and the emergency phone
        for (const value of [...PRIVATE_CONTACT, EMERGENCY_PHONE]) {
          expect(full.text).toContain(value);
        }

        await prisma.aed.update({
          where: { id: ids.fullAed },
          data: {
            publication_mode: "BASIC_INFO",
            location: { update: { geocoding_validation: { nota: SECRETS[2] } } },
          },
        });
        const basic = await call(GET, role, `/api/aeds/${ids.fullAed}`, {
          params: { id: ids.fullAed },
        });
        expect(basic.status).toBe(200);
        expect(basic.text).toContain("Villaprueba");
        for (const value of [...SECRETS, ...PRIVATE_CONTACT]) {
          expect(basic.text).not.toContain(value);
        }
      }
    );

    it.each<Role>(["owner", "verifier", "editor", "approver", "admin"])(
      "%s sees the whole record",
      async (role) => {
        const { GET } = await import("@/app/api/aeds/[id]/route");
        const res = await call(GET, role, `/api/aeds/${ids.aed}`, { params: { id: ids.aed } });
        expect(res.status).toBe(200);
        for (const value of [...SECRETS, ...PRIVATE_CONTACT]) expect(res.text).toContain(value);
      }
    );

    it.each<[Role, number]>([
      ["anonymous", 401],
      ["stranger", 403],
      ["otherTown", 403],
      ["owner", 200],
      ["verifier", 200],
      ["admin", 200],
    ])("management record, access points and history: %s gets %i", async (role, status) => {
      const detail = await import("@/app/api/admin/deas/[id]/route");
      const points = await import("@/app/api/admin/deas/[id]/access-points/route");
      const history = await import("@/app/api/aeds/[id]/publication/route");
      const init = { params: { id: ids.aed } };
      const base = `/api/admin/deas/${ids.aed}`;
      expect((await call(detail.GET, role, base, init)).status).toBe(status);
      expect((await call(points.GET, role, `${base}/access-points`, init)).status).toBe(status);
      expect((await call(history.GET, role, `/api/aeds/${ids.aed}/publication`, init)).status).toBe(
        status
      );
    });

    it.each<Role>(["anonymous", "stranger", "otherTown"])(
      "unpublished record as %s",
      async (role) => {
        const web = await import("@/app/api/aeds/[id]/route");
        const v1 = await import("@/app/api/v1/aeds/[id]/route");
        const init = { params: { id: ids.draftAed } };
        expect((await call(web.GET, role, `/api/aeds/${ids.draftAed}`, init)).status).toBe(403);
        expect((await call(v1.GET, role, `/api/v1/aeds/${ids.draftAed}`, init)).status).toBe(403);
      }
    );

    it("public page structured data", async () => {
      const { renderToStaticMarkup } = await import("react-dom/server");
      const { default: Page } = await import("@/app/dea/[id]/page");
      const html = async (id: string) => {
        const page = await Page({ params: Promise.resolve({ id }) });
        // Only the structured data: the client component is not under test
        const children = (page as { props: { children: unknown[] } }).props.children;
        return children[0] ? renderToStaticMarkup(children[0] as never) : "";
      };
      expect(await html(ids.aed)).toContain("Polideportivo Inventado");
      expect(await html(ids.draftAed)).toBe("");
      await prisma.aed.update({ where: { id: ids.draftAed }, data: { status: "PUBLISHED" } });
      expect(await html(ids.draftAed)).not.toContain("<script>alert");
    });

    it("records to verify per organization", async () => {
      const { GET } = await import("@/app/api/verify/route");
      const url = `/api/verify?organization_id=${ids.town}`;
      expect((await call(GET, "verifier", url)).text).toContain(ids.aed);
      expect((await call(GET, "otherTown", url)).text).not.toContain(ids.aed);
      expect((await call(GET, "stranger", url)).text).not.toContain(ids.aed);
    });
  });

  describe("publication and editing", () => {
    it.each<[Role, number]>([
      ["anonymous", 401],
      ["stranger", 403],
      ["otherTown", 403],
      ["owner", 403],
      ["verifier", 403],
      ["editor", 403],
      ["approver", 200],
      ["admin", 200],
    ])("visibility change: %s gets %i", async (role, status) => {
      const web = await import("@/app/api/aeds/[id]/route");
      const publication = await import("@/app/api/aeds/[id]/publication/route");
      const init = {
        method: "PATCH",
        body: { publication_mode: "NONE" },
        params: { id: ids.aed },
      };
      const expected = status === 200 ? "NONE" : "LOCATION_ONLY";

      expect((await call(web.PATCH, role, `/api/aeds/${ids.aed}`, init)).status).toBe(status);
      expect((await visibility(ids.aed)).publication_mode).toBe(expected);

      await prisma.aed.update({
        where: { id: ids.aed },
        data: { publication_mode: "LOCATION_ONLY" },
      });
      expect(
        (await call(publication.PATCH, role, `/api/aeds/${ids.aed}/publication`, init)).status
      ).toBe(status);
      expect((await visibility(ids.aed)).publication_mode).toBe(expected);
    });

    it.each<Role>(["anonymous", "stranger", "otherTown", "owner", "editor"])(
      "publication and status from the management route as %s",
      async (role) => {
        const { PATCH } = await import("@/app/api/admin/deas/[id]/route");
        for (const body of [{ publication_mode: "NONE" }, { status: "INACTIVE" }]) {
          const res = await call(PATCH, role, `/api/admin/deas/${ids.aed}`, {
            method: "PATCH",
            body,
            params: { id: ids.aed },
          });
          expect(res.status).toBe(role === "anonymous" ? 401 : 403);
        }
        expect(await visibility(ids.aed)).toEqual({
          status: "PUBLISHED",
          publication_mode: "LOCATION_ONLY",
        });
      }
    );

    it.each<[Role, boolean]>([
      ["anonymous", false],
      ["stranger", false],
      ["otherTown", false],
      ["approver", false],
      ["verifier", false],
      ["owner", true],
      ["editor", true],
      ["admin", true],
    ])("%s renaming it: allowed = %s", async (role, allowed) => {
      const web = await import("@/app/api/aeds/[id]/route");
      const admin = await import("@/app/api/admin/deas/[id]/route");
      for (const [handler, url, name] of [
        [web.PATCH, `/api/aeds/${ids.aed}`, "Nombre nuevo uno"],
        [admin.PATCH, `/api/admin/deas/${ids.aed}`, "Nombre nuevo dos"],
      ] as const) {
        const res = await call(handler, role, url, {
          method: "PATCH",
          body: { name },
          params: { id: ids.aed },
        });
        expect(res.status === 200).toBe(allowed);
        const { name: saved } = await prisma.aed.findUnique({ where: { id: ids.aed } });
        expect(saved === name).toBe(allowed);
      }
    });

    it.each<Role>(["anonymous", "stranger", "otherTown", "owner", "approver"])(
      "bulk publication as %s",
      async (role) => {
        const { POST } = await import("@/app/api/aeds/bulk-publication/route");
        const res = await call(POST, role, "/api/aeds/bulk-publication", {
          method: "POST",
          body: { aed_ids: [ids.aed, ids.fullAed], publication_mode: "NONE" },
        });
        expect([401, 403]).toContain(res.status);
        expect((await visibility(ids.aed)).publication_mode).toBe("LOCATION_ONLY");
        expect((await visibility(ids.fullAed)).publication_mode).toBe("FULL");
      }
    );

    it("verification session by role", async () => {
      const { PUT, DELETE } = await import("@/app/api/verify/[id]/route");
      const { POST } = await import("@/app/api/verify/[id]/complete/route");
      const init = { params: { id: ids.aed } };
      const url = `/api/verify/${ids.aed}`;
      for (const role of ["anonymous", "stranger", "otherTown", "owner", "editor"] as Role[]) {
        const denied = role === "anonymous" ? 401 : 403;
        const body = { step: "DEA_INFO", data: {} };
        expect((await call(PUT, role, url, { ...init, method: "PUT", body })).status).toBe(denied);
        expect((await call(DELETE, role, url, { ...init, method: "DELETE" })).status).toBe(denied);
        expect(
          (await call(POST, role, `${url}/complete`, { ...init, method: "POST", body: {} })).status
        ).toBe(denied);
      }
      expect((await call(DELETE, "verifier", url, { ...init, method: "DELETE" })).status).toBe(200);
    });

    it("duplicates by organization", async () => {
      const list = await import("@/app/api/verify/duplicates/route");
      const one = await import("@/app/api/verify/duplicates/[id]/route");
      await prisma.aed.update({
        where: { id: ids.aed },
        data: { requires_attention: true, status: "PENDING_REVIEW" },
      });
      expect((await call(list.GET, "verifier", "/api/verify/duplicates")).text).toContain(ids.aed);
      const url = `/api/verify/duplicates/${ids.aed}`;
      for (const role of ["stranger", "otherTown"] as Role[]) {
        expect((await call(list.GET, role, "/api/verify/duplicates")).text).not.toContain(ids.aed);
        expect((await call(one.GET, role, url, { params: { id: ids.aed } })).status).toBe(403);
        const res = await call(one.PUT, role, url, {
          method: "PUT",
          body: { action: "confirm_duplicate" },
          params: { id: ids.aed },
        });
        expect(res.status).toBe(403);
      }
      expect((await visibility(ids.aed)).status).toBe("PENDING_REVIEW");
    });

    it("duplicates: candidate record by role", async () => {
      const { GET } = await import("@/app/api/verify/duplicates/[id]/route");
      await prisma.aed.update({
        where: { id: ids.aed },
        data: {
          requires_attention: true,
          internal_notes: [
            { type: "duplicate", text: 'Similar a "Biblioteca Inventada" en "Calle Inventada 1"' },
          ],
        },
      });
      const url = `/api/verify/duplicates/${ids.aed}`;
      const candidate = async (role: Role) => {
        const res = await call(GET, role, url, { params: { id: ids.aed } });
        expect(res.status).toBe(200);
        return JSON.stringify(JSON.parse(res.text).candidateAed);
      };
      expect(await candidate("verifier")).toContain(ids.fullAed);
      expect(await candidate("verifier")).not.toContain(SECRETS[2]);
      expect(await candidate("admin")).toContain(SECRETS[2]);
      await prisma.aed.update({ where: { id: ids.fullAed }, data: { status: "PENDING_REVIEW" } });
      expect(await candidate("verifier")).toBe("null");
    });

    it.each<[Role, number]>([
      ["anonymous", 401],
      ["stranger", 403],
      ["owner", 403],
      ["editor", 403],
      ["approver", 403],
      ["admin", 200],
    ])("permanent deletion: %s gets %i", async (role, status) => {
      const { DELETE } = await import("@/app/api/admin/deas/[id]/route");
      const res = await call(DELETE, role, `/api/admin/deas/${ids.aed}`, {
        method: "DELETE",
        params: { id: ids.aed },
      });
      expect(res.status).toBe(status);
      expect(await prisma.aed.count({ where: { id: ids.aed } })).toBe(status === 200 ? 0 : 1);
    });

    it.each<Role>(["owner", "editor"])("coordinates and control fields as %s", async (role) => {
      const { PATCH } = await import("@/app/api/admin/deas/[id]/route");
      const patch = async (body: unknown) =>
        (
          await call(PATCH, role, `/api/admin/deas/${ids.aed}`, {
            method: "PATCH",
            body,
            params: { id: ids.aed },
          })
        ).status;
      expect(await patch({ latitude: null })).toBe(400);
      expect(await patch({ longitude: 900 })).toBe(400);
      expect(await patch({ latitude: 0, longitude: 0 })).toBe(400);
      expect(await patch({ latitude: 0 })).toBe(200);
      expect(await patch({ longitude: 0 })).toBe(400);
      for (const field of ["code", "source_details", "external_reference"]) {
        expect(await patch({ [field]: "Inventado" })).toBe(403);
      }
      expect(await patch({ verification_method: "photo_verification" })).toBe(403);
      expect(await patch({ source_origin: "CITIZEN_REPORT" })).toBe(403);
      expect(await patch({ rejection_reason: "Inventado" })).toBe(403);
      expect(await patch({ internal_notes: [] })).toBe(403);
      expect(await patch({ requires_attention: true })).toBe(403);
      expect(await patch({ latitude: 40.0002, longitude: -3.0002 })).toBe(200);
      const saved = await prisma.aed.findUnique({ where: { id: ids.aed } });
      expect(saved.latitude).toBeCloseTo(40.0002);
      expect(JSON.stringify(saved.internal_notes)).toContain(SECRETS[2]);
    });

    it("concurrent changes while saving", async () => {
      vi.stubEnv("AWS_S3_BUCKET_NAME", "inventado");
      const { PATCH } = await import("@/app/api/admin/deas/[id]/route");
      const { getS3Client } = await import("@/lib/s3");
      const retired = { status: "INACTIVE", publication_mode: "NONE" };
      const published = { status: "PUBLISHED", publication_mode: "LOCATION_ONLY" };
      const upload = vi.spyOn(getS3Client(), "send").mockImplementation((async () => {
        await prisma.aed.update({ where: { id: ids.aed }, data: retired });
        return {};
      }) as never);
      const save = async (role: Role, body: Record<string, unknown>) => {
        await prisma.aed.update({ where: { id: ids.aed }, data: published });
        const addImages = [{ url: "data:image/png;base64,AAAA", type: "FRONT" }];
        const res = await call(PATCH, role, `/api/admin/deas/${ids.aed}`, {
          method: "PATCH",
          body: { addImages, ...body },
          params: { id: ids.aed },
        });
        return [res.status, await visibility(ids.aed)];
      };
      try {
        expect(await save("editor", published)).toEqual([200, retired]);
        expect(await save("admin", { publication_mode: "FULL" })).toEqual([409, retired]);
        expect(upload).toHaveBeenCalledTimes(2);
      } finally {
        upload.mockRestore();
        vi.unstubAllEnvs();
      }
    });

    it("verification date after editing photos", async () => {
      const web = await import("@/app/api/aeds/[id]/route");
      const admin = await import("@/app/api/admin/deas/[id]/route");
      const old = new Date("2020-01-01T00:00:00Z");
      const renews = async (role: Role, url: string, handler: unknown, ghost = false) => {
        await prisma.aed.update({ where: { id: ids.aed }, data: { last_verified_at: old } });
        const image = await prisma.aedImage.create({
          data: { aed_id: ids.aed, type: "FRONT", original_url: "https://example.invalid/a.jpg" },
        });
        const res = await call(handler, role, url, {
          method: "PATCH",
          body: { deleteImageIds: [ghost ? ids.job : image.id] },
          params: { id: ids.aed },
        });
        expect(res.status).toBe(200);
        const saved = await prisma.aed.findUnique({ where: { id: ids.aed } });
        return saved.last_verified_at.getTime() !== old.getTime();
      };
      for (const [url, handler] of [
        [`/api/aeds/${ids.aed}`, web.PATCH],
        [`/api/admin/deas/${ids.aed}`, admin.PATCH],
      ] as const) {
        expect(await renews("editor", url, handler)).toBe(false);
        expect(await renews("admin", url, handler, true)).toBe(false);
        expect(await renews("admin", url, handler)).toBe(true);
      }
    });

    it("editing a contact used by several AEDs", async () => {
      const { PATCH } = await import("@/app/api/admin/deas/[id]/route");
      const { responsible_id } = await prisma.aed.findUnique({ where: { id: ids.fullAed } });
      await prisma.aed.update({ where: { id: ids.aed }, data: { responsible_id } });
      const res = await call(PATCH, "owner", `/api/admin/deas/${ids.aed}`, {
        method: "PATCH",
        body: { responsible: { phone: "600333333" } },
        params: { id: ids.aed },
      });
      expect(res.status).toBe(200);
      const contact = async (id: string) =>
        (await prisma.aed.findUnique({ where: { id }, include: { responsible: true } }))
          .responsible;
      expect(await contact(ids.aed)).toMatchObject({
        phone: "600333333",
        name: "Responsable Inventado",
      });
      expect((await contact(ids.fullAed)).phone).toBe(PRIVATE_CONTACT[1]);
    });

    it("status changes with edit and verify permissions", async () => {
      const { PATCH } = await import("@/app/api/admin/deas/[id]/route");
      const patch = async (body: unknown) =>
        (
          await call(PATCH, "editor", `/api/admin/deas/${ids.aed}`, {
            method: "PATCH",
            body,
            params: { id: ids.aed },
          })
        ).status;
      const member = { organization_id: ids.town, user_id: ids.editor };
      await prisma.organizationMember.updateMany({ where: member, data: { can_verify: true } });
      try {
        expect(await patch({ status: "INACTIVE" })).toBe(403);
        expect(await patch({ status: "REJECTED", rejection_reason: "Inventado" })).toBe(200);
        expect(await patch({ status: "DRAFT" })).toBe(403);
        expect((await visibility(ids.aed)).status).toBe("REJECTED");
      } finally {
        await prisma.organizationMember.updateMany({ where: member, data: { can_verify: false } });
      }
    });

    it("completing the verification of a rejected record", async () => {
      const { POST } = await import("@/app/api/verify/[id]/complete/route");
      await prisma.aedValidation.create({
        data: { aed_id: ids.aed, type: "IMAGES", status: "IN_PROGRESS", data: {} },
      });
      const complete = async (role: Role) =>
        (
          await call(POST, role, `/api/verify/${ids.aed}/complete`, {
            method: "POST",
            body: {},
            params: { id: ids.aed },
          })
        ).status;
      await prisma.aed.update({ where: { id: ids.aed }, data: { status: "REJECTED" } });
      expect(await complete("verifier")).toBe(409);
      expect((await visibility(ids.aed)).status).toBe("REJECTED");
      expect(await complete("admin")).toBe(200);
      expect((await visibility(ids.aed)).status).toBe("PUBLISHED");
    });

    it("status changes with verify permission only", async () => {
      const { PATCH } = await import("@/app/api/aeds/[id]/route");
      const change = async (from: string, to: string) => {
        await prisma.aed.update({ where: { id: ids.aed }, data: { status: from } });
        const res = await call(PATCH, "verifier", `/api/aeds/${ids.aed}`, {
          method: "PATCH",
          body: { status: to },
          params: { id: ids.aed },
        });
        return [res.status, (await visibility(ids.aed)).status];
      };
      expect(await change("REJECTED", "DRAFT")).toEqual([403, "REJECTED"]);
      expect(await change("INACTIVE", "PENDING_REVIEW")).toEqual([403, "INACTIVE"]);
      expect(await change("DRAFT", "PUBLISHED")).toEqual([403, "DRAFT"]);
      expect(await change("PUBLISHED", "INACTIVE")).toEqual([403, "PUBLISHED"]);
      expect(await change("PENDING_REVIEW", "REJECTED")).toEqual([200, "REJECTED"]);
    });

    it("a town completes a normal verification", async () => {
      const { POST } = await import("@/app/api/verify/[id]/complete/route");
      await prisma.aed.update({ where: { id: ids.aed }, data: { status: "PENDING_REVIEW" } });
      await prisma.aedValidation.create({
        data: { aed_id: ids.aed, type: "IMAGES", status: "IN_PROGRESS", data: {} },
      });
      const res = await call(POST, "verifier", `/api/verify/${ids.aed}/complete`, {
        method: "POST",
        body: {},
        params: { id: ids.aed },
      });
      expect(res.status).toBe(200);
      expect((await visibility(ids.aed)).status).toBe("PUBLISHED");
    });

    it("access follows the current account role and state", async () => {
      const { GET } = await import("@/app/api/export/route");
      const { PATCH } = await import("@/app/api/admin/deas/[id]/route");
      const init = { method: "PATCH", body: { name: "Otro" }, params: { id: ids.aed } };
      const url = `/api/admin/deas/${ids.aed}`;
      try {
        await prisma.user.update({ where: { id: ids.admin }, data: { role: "USER" } });
        expect((await call(GET, "admin", "/api/export")).status).toBe(403);
        await prisma.user.update({ where: { id: ids.owner }, data: { is_active: false } });
        expect((await call(PATCH, "owner", url, init)).status).toBe(401);
      } finally {
        await prisma.user.update({ where: { id: ids.admin }, data: { role: "ADMIN" } });
        await prisma.user.update({ where: { id: ids.owner }, data: { is_active: true } });
      }
    });
  });

  describe("exports, imports and background jobs", () => {
    it("source and job fields in the management record", async () => {
      const { GET } = await import("@/app/api/admin/deas/[id]/route");
      const source = await prisma.externalDataSource.create({
        data: {
          name: `Fuente inventada ${Date.now()}`,
          type: "REST_API",
          source_origin: "WEB_FORM",
          config: { authToken: CREDENTIALS[1] },
        },
      });
      await prisma.batchJob.update({
        where: { id: ids.job },
        data: { metadata: { import_context: { sharePointAuth: CREDENTIALS[0] } } },
      });
      await prisma.aed.update({
        where: { id: ids.aed },
        data: { batch_job_id: ids.job, data_source_id: source.id },
      });
      for (const role of ["owner", "verifier", "admin"] as Role[]) {
        const res = await call(GET, role, `/api/admin/deas/${ids.aed}`, {
          params: { id: ids.aed },
        });
        expect(res.status).toBe(200);
        expect(res.text).toContain("Fuente inventada");
        for (const credential of CREDENTIALS) expect(res.text).not.toContain(credential);
      }
    });

    it("job route handlers called directly", async () => {
      const job = await import("@/app/api/batch/[jobId]/route");
      const stats = await import("@/app/api/batch/stats/route");
      const recover = await import("@/app/api/batch/recover/route");
      const cancel = await import("@/app/api/batch/[jobId]/cancel/route");
      const params = Promise.resolve({ jobId: ids.job });
      const url = `/api/batch/${ids.job}`;
      for (const [role, status] of [
        ["anonymous", 401],
        ["editor", 403],
      ] as Array<[Role, number]>) {
        expect((await job.GET(request(role, url), { params })).status).toBe(status);
        expect((await job.DELETE(request(role, url), { params })).status).toBe(status);
        expect((await cancel.POST(request(role, url), { params })).status).toBe(status);
        expect((await stats.GET(request(role, "/api/batch/stats"))).status).toBe(status);
        expect((await recover.POST(request(role, "/api/batch/recover"))).status).toBe(status);
      }
      expect((await job.GET(request("admin", url), { params })).status).toBe(200);
    });

    it.each<Role>(["anonymous", "stranger", "owner", "editor", "otherTown"])(
      "exports and jobs as %s",
      async (role) => {
        const exports = await import("@/app/api/export/route");
        const batch = await import("@/app/api/batch/route");
        const denied = role === "anonymous" ? 401 : 403;
        const post = { method: "POST", body: { type: "AED_CSV_EXPORT", name: "x", config: {} } };
        expect((await call(exports.GET, role, "/api/export")).status).toBe(denied);
        expect((await call(exports.POST, role, "/api/export", post)).status).toBe(denied);
        expect((await call(batch.GET, role, "/api/batch")).status).toBe(denied);
        expect((await call(batch.POST, role, "/api/batch", post)).status).toBe(denied);
        expect(await prisma.batchJob.count()).toBe(1);
      }
    );

    it("an admin lists exports and jobs", async () => {
      const exports = await import("@/app/api/export/route");
      const batch = await import("@/app/api/batch/route");
      expect((await call(exports.GET, "admin", "/api/export")).status).toBe(200);
      expect((await call(batch.GET, "admin", "/api/batch")).status).toBe(200);
    });

    it.each<[Role, number]>([
      ["anonymous", 401],
      ["stranger", 404],
      ["otherTown", 404],
      ["editor", 200],
      ["admin", 200],
    ])("details and errors of an import: %s gets %i", async (role, status) => {
      const detail = await import("@/app/api/import/[id]/route");
      const errors = await import("@/app/api/import/[id]/errors/route");
      const init = { params: { id: ids.job } };
      const url = `/api/import/${ids.job}`;
      expect((await call(detail.GET, role, url, init)).status).toBe(status);
      expect((await call(errors.GET, role, `${url}/errors`, init)).status).toBe(status);
    });

    it("file paths accepted when validating an import", async () => {
      const { POST } = await import("@/app/api/import/validate/route");
      const outside = path.join(os.tmpdir(), "fuera-inventado.csv");
      const uploads = path.join(os.tmpdir(), "dea-imports");
      const inside = path.join(uploads, "prueba-inventada.csv");
      mkdirSync(uploads, { recursive: true });
      writeFileSync(outside, "nombre\nNO-DEBE-LEERSE\n");
      writeFileSync(inside, "nombre\nDea Inventado\n");
      const mappings = [{ csvColumn: "nombre", systemFieldKey: "proposedName" }];
      const validate = (role: Role, filePath: string) =>
        call(POST, role, "/api/import/validate", {
          method: "POST",
          body: { filePath, mappings },
        });
      try {
        expect((await validate("anonymous", inside)).status).toBe(401);
        expect((await validate("stranger", inside)).status).toBe(403);
        for (const file of [outside, `${uploads}/../fuera-inventado.csv`]) {
          const res = await validate("editor", file);
          expect(res.status).toBe(400);
          expect(res.text).not.toContain("NO-DEBE-LEERSE");
        }
        expect((await validate("editor", inside)).status).toBe(200);

        const start = await import("@/app/api/import/route");
        const res = await call(start.POST, "editor", "/api/import", {
          method: "POST",
          body: { filePath: outside, mappings, organizationId: ids.town },
        });
        expect(res.status).toBe(400);
        expect(existsSync(outside)).toBe(true);
      } finally {
        rmSync(outside, { force: true });
        rmSync(inside, { force: true });
      }
    });
  });
});
