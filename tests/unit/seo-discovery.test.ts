import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: vi.fn() } }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(load: T) => load }));

import { prisma } from "@/lib/db";
import { GUIDE_SLUGS } from "@/lib/guides";
import sitemap from "@/app/sitemap";
import { metadata } from "@/app/app/page";

describe("public page discovery", () => {
  it("shouldListEachPublicPageOnceWhenDatabaseReturnsNoCities", async () => {
    vi.mocked(prisma.$queryRaw).mockResolvedValueOnce([]);

    const result = await sitemap();

    expect(result.map(({ url }) => url)).toEqual(
      expect.arrayContaining([
        "https://deamap.es/app",
        ...GUIDE_SLUGS.map((slug) => `https://deamap.es/guia/${slug}`),
      ])
    );
    expect(result.map(({ url }) => url)).toHaveLength(new Set(result.map(({ url }) => url)).size);
  });

  it("shouldUseDownloadPageCanonicalWhenGeneratingAppMetadata", () => {
    expect(metadata.alternates?.canonical).toBe("/app");
  });
});
