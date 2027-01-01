import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import nextConfig from "../../../next.config";

const next = vi.hoisted(() => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));
const db = vi.hoisted(() => ({
  aed: { findUnique: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  externalDataSource: { findUnique: vi.fn(), update: vi.fn() },
  $queryRaw: vi.fn(),
  $executeRaw: vi.fn(),
  $transaction: vi.fn(),
}));
const engine = vi.hoisted(() => {
  const fake = { processChunk: vi.fn(), from: vi.fn(), getJobId: () => "job", on: () => fake };
  return fake;
});

vi.mock("next/cache", () => next);
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({
  AuthError: class extends Error {},
  requireAdminOrAedPermission: async () => ({ user: { userId: "u", email: "u@example.org" } }),
}));
vi.mock("@/lib/audit", () => ({
  appendInternalNote: () => [],
  recordStatusChange: vi.fn(),
  recordFieldChange: vi.fn(),
}));
vi.mock("@batchactions/core", () => ({
  BatchEngine: Object.assign(
    function BatchEngine() {
      return engine;
    },
    { restore: async () => engine }
  ),
}));
vi.mock("@batchactions/state-prisma", () => ({
  PrismaStateStore: function PrismaStateStore() {
    return { getProgress: async () => ({}) };
  },
}));
vi.mock("@/import/infrastructure/hooks/syncHooks", () => ({
  createSyncHooks: () => ({ hooks: {}, clearCache: () => undefined }),
}));

import { PUT } from "@/app/api/verify/duplicates/[id]/route";
import { ExternalSyncService } from "@/import/application/services/ExternalSyncService";
import { invalidateAedCaches, invalidateAllAedCaches } from "@/lib/cache-invalidation";

const expiredNow = () => expect(next.revalidateTag).toHaveBeenCalledWith("places", { expire: 0 });

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation((run: (tx: typeof db) => unknown) => run(db));
});

describe("place index invalidation", () => {
  it.each([
    ["one AED", () => invalidateAedCaches("a")],
    ["many AEDs", () => invalidateAllAedCaches()],
  ])("shouldExpireTheIndexAtOnceAfterChanging %s", (_name, invalidate) => {
    invalidate();

    expiredNow();
  });

  it("shouldExpireTheIndexWhenADuplicateIsConfirmed", async () => {
    db.aed.findUnique.mockResolvedValue({ id: "a", status: "PUBLISHED" });
    db.aed.update.mockResolvedValue({ id: "a" });

    const response = await PUT(
      new NextRequest("http://local/api/verify/duplicates/a", {
        method: "PUT",
        body: JSON.stringify({ action: "confirm_duplicate" }),
      }),
      { params: Promise.resolve({ id: "a" }) }
    );

    expect(response.status).toBe(200);
    expiredNow();
  });

  it("shouldExpireTheIndexAfterASyncChunkThatDoesNotFinishTheJob", async () => {
    engine.processChunk.mockResolvedValue({ done: false });
    const service = new ExternalSyncService(
      db as never,
      {
        findById: async () => ({
          name: "source",
          isActive: true,
          type: "REST_API",
          config: { fieldMappings: { name: "name" } },
        }),
      } as never
    );
    const internals = service as unknown as Record<string, () => Promise<unknown>>;
    internals.fetchAsNdjson = async () => ({ ndjson: "", totalCount: 0 });
    internals.cacheNdjson = async () => undefined;
    internals.getCachedNdjson = async () => "";
    internals.upsertJobRegistry = async () => undefined;
    internals.updateJobRegistry = async () => undefined;

    await service.startSync({ dataSourceId: "d", userId: "u" });
    expiredNow();

    next.revalidateTag.mockClear();
    await service.resumeSync({
      jobId: "job",
      syncContext: {
        dataSourceId: "d",
        sourceOrigin: "EXTERNAL_API",
        syncFrequency: "DAILY",
        regionCode: "",
        dataSourceName: "source",
        dryRun: false,
      },
    });
    expiredNow();
  });

  it("shouldExpireTheIndexAfterDeactivatingDisappearedAeds", async () => {
    const order: string[] = [];
    next.revalidateTag.mockImplementation(() => order.push("invalidate"));
    db.externalDataSource.findUnique.mockResolvedValue({
      name: "source",
      auto_deactivate_missing: true,
    });
    db.$queryRaw.mockResolvedValueOnce([{ id: "i", aed_id: "a" }]).mockResolvedValueOnce([]);
    db.aed.findMany.mockResolvedValue([{ id: "a", status: "PUBLISHED" }]);
    db.aed.update.mockImplementation(async () => order.push("deactivate"));

    const service = new ExternalSyncService(db as never, {} as never);
    await (
      service as unknown as {
        detectDisappearedIdentifiers(id: string, since: Date): Promise<void>;
      }
    ).detectDisappearedIdentifiers("d", new Date());

    expect(order).toEqual(["deactivate", "invalidate"]);
  });
});

describe("sitemap caching", () => {
  it("shouldNotDeclareACachePolicyThatAlsoAppliesToErrors", async () => {
    const rules = await nextConfig.headers!();
    const cached = rules.filter((rule) =>
      rule.headers.some(({ key, value }) => key === "Cache-Control" && value.includes("86400"))
    );

    expect(cached.map((rule) => rule.source).join()).not.toContain("sitemap");
  });
});
