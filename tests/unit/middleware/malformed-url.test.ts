// @vitest-environment node
import { NextRequest } from "next/server";
import { describe, expect, it } from "vitest";

import { middleware } from "@/middleware";

describe("malformed addresses", () => {
  it.each(["/locations/spain/%E0%A4%A", "/locations/%", "/dea/%ff"])(
    "shouldAnswerBadRequestInsteadOfFailing %s",
    async (path) => {
      const response = await middleware(new NextRequest(`https://deamap.es${path}`));

      expect(response.status).toBe(400);
    }
  );

  it("shouldLetAValidEncodedAddressThrough", async () => {
    const response = await middleware(
      new NextRequest("https://deamap.es/locations/spain/andalucia/M%C3%A1laga")
    );

    expect(response.status).toBe(200);
  });
});
