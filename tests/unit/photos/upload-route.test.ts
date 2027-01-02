// @vitest-environment node
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/upload/route";
import { isCommunityPhotoUrl } from "@/lib/photo-origin";

const send = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/lib/auth", () => ({ requireAuth: async () => ({ userId: "u" }) }));
vi.mock("@/lib/s3", async (original) => ({
  ...(await original<typeof import("@/lib/s3")>()),
  getS3Client: () => ({ send }),
}));

beforeAll(() => {
  process.env.AWS_S3_BUCKET_NAME = "deatest";
});

describe("POST /api/upload", () => {
  it.each([
    ["image/jpeg", "jpg"],
    ["image/png", "png"],
    ["image/webp", "webp"],
  ])("does not put the name of the %s file in the address", async (type, extension) => {
    const body = new FormData();
    body.append("file", new File(["x"], "DNI de Fulano.jpg", { type }));
    body.append("prefix", "dea-community");
    const answer = await POST(new NextRequest("http://localhost/x", { method: "POST", body }));
    const { url } = await answer.json();
    expect(url).not.toMatch(/DNI|Fulano/);
    expect(url).toMatch(new RegExp(`/dea-community/\\d+-[0-9a-f-]{36}\\.${extension}$`));
    expect(isCommunityPhotoUrl(url)).toBe(true);
  });
});
