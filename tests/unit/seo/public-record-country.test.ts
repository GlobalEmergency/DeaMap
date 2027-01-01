// @vitest-environment node
/** The public record carries the country, and nothing else that its publication mode hides. */
import { NextRequest } from "next/server";
import { describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/aeds/[id]/route";

const db = vi.hoisted(() => ({ aed: { findUnique: vi.fn() } }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", async (original) => ({
  ...(await original<typeof import("@/lib/auth")>()),
  getUserFromRequest: async () => null,
}));

const BASE = ["id", "code", "name", "latitude", "longitude", "publication_mode"];
const ADDED = ["country_code", "last_verified_at"];
const HIDDEN = ["admin_level_1", "data_source", "data_source_id", "Fuente", "secreto"];

const stored = (publication_mode: string) => ({
  id: "aed-1",
  code: "PRUEBA-1",
  name: "Equipo de prueba",
  status: "PUBLISHED",
  publication_mode,
  country_code: "ES",
  latitude: null,
  longitude: null,
  last_verified_at: null,
  establishment_type: "Farmacia",
  internal_notes: "secreto",
  data_source_id: "source-1",
  data_source: { name: "Fuente" },
  location: { admin_level_1: "secreto", city_name: "Juzbado", street_name: "Inventada" },
  responsible: { name: "secreto", phone: "secreto" },
  schedule: null,
  images: [],
});

describe("public record", () => {
  it.each([
    ["LOCATION_ONLY", [...BASE, "location", "schedule", ...ADDED]],
    ["BASIC_INFO", [...BASE, "establishment_type", "location", "schedule", ...ADDED]],
  ])("shouldAddOnlyTheCountryIn %s", async (mode, fields) => {
    db.aed.findUnique.mockResolvedValue(stored(mode));

    const response = await GET(new NextRequest("http://localhost/api/aeds/aed-1"), {
      params: Promise.resolve({ id: "aed-1" }),
    });
    const body = await response.json();

    expect(body.data.country_code).toBe("ES");
    expect(Object.keys(body.data).sort()).toEqual([...fields].sort());
    for (const hidden of HIDDEN) expect(JSON.stringify(body)).not.toContain(hidden);
  });
});
