// @vitest-environment node
/**
 * POST /api/aeds against a real, empty, disposable database:
 * WEB_FORM_TEST_DATABASE_URL=postgresql://... npx vitest run tests/integration/aeds-web-form
 */
import { inspect } from "node:util";

import { NextRequest } from "next/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "@/generated/client/client";

const DB_URL = process.env.WEB_FORM_TEST_DATABASE_URL;

const session = vi.hoisted(() => ({ user: null as { userId: string } | null }));
vi.mock("@/lib/auth", () => ({ getUserFromRequest: async () => session.user }));
vi.mock("@/lib/cache-invalidation", () => ({ invalidateAedCaches: () => undefined }));

describe.skipIf(!DB_URL)("AEDs sent through the web form", () => {
  let prisma: PrismaClient;
  let POST: (request: NextRequest) => Promise<globalThis.Response>;
  let caller = 0;
  const logged: unknown[] = [];

  beforeAll(async () => {
    process.env.DATABASE_URL = DB_URL;
    process.env.AWS_S3_BUCKET_NAME = "deatest";
    ({ prisma } = await import("@/lib/db"));
    ({ POST } = await import("@/app/api/aeds/route"));
    if ((await prisma.aed.count()) > 0) {
      throw new Error("The database is not empty: refusing to touch it");
    }
  });
  beforeEach(async () => {
    await prisma.aed.deleteMany();
    session.user = null;
    logged.length = 0;
    for (const level of ["log", "info", "warn", "error"] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => void logged.push(...args));
    }
  });

  const KEY = "3f0c1d2e-0000-4000-8000-000000000001";
  const someone = { userId: "11111111-0000-4000-8000-000000000001" };
  const url = (name: string) =>
    `https://deatest.s3.eu-west-1.amazonaws.com/dea-community/${name}.jpg`;
  const form = (extra: object = {}) => ({
    name: "Farmacia Inventada",
    source_details: "test",
    latitude: 0.5,
    longitude: 0.5,
    location: { street_name: "Calle Falsa", street_number: "3", city_name: "Pueblo" },
    images: [{ original_url: url("a"), type: "FRONT", order: 1 }],
    ...extra,
  });
  const addressOnly = (extra: object = {}) =>
    form({ latitude: undefined, longitude: undefined, ...extra });
  async function post(body: object) {
    const request = new NextRequest("http://localhost/api/aeds", {
      method: "POST",
      headers: { "x-forwarded-for": `10.0.0.${++caller}` },
      body: JSON.stringify(body),
    });
    const response = await POST(request);
    return { status: response.status, body: await response.json() };
  }
  /** What a refusal says, without the identifier of the AED it matched */
  const refusal = (answer: { status: number; body: { error?: string } }) => [
    answer.status,
    answer.body.error,
    Object.keys(answer.body).sort(),
  ];

  it("only confirms a repeated submission, whatever has been added to the AED since", async () => {
    const sent = form({ submission_id: KEY });
    const first = await post(sent);
    await prisma.aedImage.create({
      data: { aed_id: first.body.data.id, original_url: url("of-another-person"), type: "CONTEXT" },
    });
    const again = await post(sent);

    expect([first.status, again.status]).toEqual([201, 200]);
    expect(again.body).toEqual({ success: true });
    expect(await prisma.aed.count()).toBe(1);
  });

  it("keeps the key and its fingerprint out of the answers, the logs and the notes", async () => {
    const sent = form({ submission_id: KEY });
    const first = await post(sent);
    const again = await post(sent);
    const stored = await prisma.aed.findFirstOrThrow({ omit: { sync_content_hash: false } });
    const fingerprint = stored.sync_content_hash!;
    const seen = JSON.stringify([first.body, again.body, logged, stored.internal_notes]);

    expect(fingerprint).toMatch(/^web-form:[0-9a-f]{64}$/);
    expect(first.body.data.sync_content_hash).toBeNull();
    expect(seen).not.toContain(KEY);
    expect(seen).not.toContain(fingerprint);
    expect(JSON.stringify(stored)).not.toContain(KEY);
    // No route gets it from the database unless it asks for it
    expect(await prisma.aed.findFirstOrThrow()).not.toHaveProperty("sync_content_hash");
  });

  it.each([
    ["with coordinates", form],
    ["with the address only", addressOnly],
  ])("creates one AED when two copies arrive at once, %s", async (_, body) => {
    const sent = body({ submission_id: KEY });
    const results = await Promise.all([post(sent), post(sent)]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await prisma.aed.count()).toBe(1);
  });

  it.each([
    ["another session", someone, { userId: "22222222-0000-4000-8000-000000000002" }, {}],
    ["a session that has expired", someone, null, {}],
    ["somebody who was not signed in", null, someone, {}],
    ["other content", null, null, { observations: "x", name: "Farmacia  Inventada" }],
  ])("treats the key of %s as a normal submission", async (_, before, after, change) => {
    session.user = before;
    await post(form({ submission_id: KEY }));
    session.user = after;
    const withKey = await post(form({ submission_id: KEY, ...change }));
    const withoutKey = await post(form(change));

    expect(withKey.body.data?.id).toBeUndefined();
    expect(refusal(withKey)).toEqual(refusal(withoutKey));
    expect(withKey.status).toBe(409);
  });

  it("still recognises the retry if a photo only went up the second time", async () => {
    await post(form({ submission_id: KEY, images: [] }));
    const again = await post(form({ submission_id: KEY }));

    expect([again.status, again.body]).toEqual([200, { success: true }]);
    expect(await prisma.aedImage.count()).toBe(0);
  });

  it("logs a failure without the fingerprint or what was sent", async () => {
    // A wrong type makes the database client quote the whole write in its error
    const answer = await post(form({ submission_id: KEY, provisional_number: "x" }));
    const log = inspect(logged, { depth: 10 });

    expect(answer.status).toBe(500);
    expect(log).toContain("PrismaClientValidationError");
    expect(log).not.toMatch(/[0-9a-f]{64}|Farmacia Inventada|Calle Falsa/);
  });

  it("recognises its own fingerprint whatever origin the record has by then", async () => {
    const sent = form({ submission_id: KEY });
    await post(sent);
    await prisma.aed.updateMany({ data: { source_origin: "EXTERNAL_API" } });

    expect((await post(sent)).body).toEqual({ success: true });
  });

  it("leaves duplicates of the address alone, as before", async () => {
    const results = [await post(addressOnly()), await post(addressOnly())];

    expect(results.map((r) => r.status)).toEqual([201, 201]);
  });
});
