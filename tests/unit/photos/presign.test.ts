// @vitest-environment node
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { NextRequest } from "next/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

import { POST as presign } from "@/app/api/upload/presign/route";
import { middleware } from "@/middleware";

vi.mock("@aws-sdk/s3-request-presigner", async (original) => {
  const real = await original<typeof import("@aws-sdk/s3-request-presigner")>();
  return { getSignedUrl: vi.fn(real.getSignedUrl) };
});

beforeAll(() => {
  process.env.AWS_S3_BUCKET_NAME = "deatest";
  process.env.AWS_ACCESS_KEY_ID = "falso";
  process.env.AWS_SECRET_ACCESS_KEY = "falso";
});

const ask = (body: unknown) =>
  new NextRequest("http://localhost/api/upload/presign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
const photo = { filename: "nombre-propio.jpg", contentType: "image/jpeg", size: 1234 };
const signed = async (body: unknown) => {
  const data = await (await presign(ask(body))).json();
  return { key: data.key as string, url: new URL(data.uploadUrl) };
};

describe("upload URL", () => {
  it("still needs a session", async () => {
    expect((await middleware(ask(photo))).status).toBe(401);
  });

  it("names the file at random, in the community folder", async () => {
    const first = await signed({ ...photo, prefix: "otra" });
    const second = await signed(photo);
    expect(first.key).toMatch(/^dea-community\/[0-9a-f-]{36}\.jpg$/);
    expect(second.key).not.toBe(first.key);
  });

  it("carries no checksum of an empty body and fixes the size", async () => {
    const { url } = await signed(photo);
    expect([...url.searchParams.keys()].filter((k) => k.includes("checksum"))).toEqual([]);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toContain("content-length");
  });

  it.each([undefined, 0, 1.5, "100", 10 * 1024 * 1024 + 1])(
    "refuses a size of %s",
    async (size) => {
      expect((await presign(ask({ ...photo, size }))).status).toBe(400);
    }
  );

  it("does not tell the client what failed inside", async () => {
    vi.mocked(getSignedUrl).mockRejectedValueOnce(new Error("detalle interno"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await presign(ask(photo));
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("detalle interno");
  });
});
