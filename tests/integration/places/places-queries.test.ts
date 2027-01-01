// @vitest-environment node
/**
 * The queries behind the location pages, against a real database with made-up data.
 *
 * Needs a disposable PostGIS database with the migrations applied:
 *   PLACES_TEST_DATABASE_URL=postgresql://... DATABASE_URL=<same> npx vitest run tests/integration/places
 * Skipped otherwise. It refuses to run against anything that is not localhost.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const DB_URL = process.env.PLACES_TEST_DATABASE_URL;
if (DB_URL && !["127.0.0.1", "localhost"].includes(new URL(DB_URL).hostname)) {
  throw new Error("PLACES_TEST_DATABASE_URL must point to a local disposable database");
}

vi.mock("next/server", () => ({ connection: async () => undefined }));
/** Everything handed to the data cache, as it would be stored. */
const cached = vi.hoisted((): string[] => []);
vi.mock("next/cache", () => ({
  unstable_cache:
    <A extends unknown[], R>(load: (...args: A) => Promise<R>) =>
    async (...args: A) => {
      const value = await load(...args);
      cached.push(JSON.stringify(value));
      return value;
    },
}));

const uuid = (n: number) => `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;

interface Made {
  city: string;
  country?: string;
  region?: string;
  source?: number;
  point?: [number | null, number | null];
  street?: string;
}

// Made up places: the names only have to be absent from any other test.
const MADE: Made[] = [
  { city: "Villaensayo", source: 1, point: [41.0, -4.0], street: "Calle Uno" },
  { city: "Villaensayo", source: 1, point: [41.2, -4.2] },
  // Incomplete and out of the country: neither may move the city.
  { city: "Villaensayo", source: 1, point: [43.0, null] },
  { city: "Villaensayo", source: 1, point: [10.0, 10.0] },
  { city: "Villaensayo", region: "Andalucía", source: 1 },
  { city: "Ciudadensayo", source: 2, point: [-34.9, -56.2] },
  { city: "Ciudadensayo", country: "UY", region: "Ciudadensayo", source: 2 },
  { city: "Ciudadensayo", source: 3 },
];

const SOURCES = [
  [1, "Fuente de ensayo Junta", "https://analisis.datosabiertos.jcyl.es/x"],
  [2, "Fuente de ensayo Uruguay", "HTTPS://CatalogoDatos.GUB.uy/privado/x.csv?token=ensayo"],
  [3, "Fuente de ensayo Francia", "https://tabular-api.data.gouv.fr/x"],
] as const;

describe.skipIf(!DB_URL)("location page queries", () => {
  beforeAll(async () => {
    const { prisma } = await import("@/lib/db");
    for (const [n, name, fileUrl] of SOURCES) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO external_data_sources (id, name, type, config, source_origin, created_at, updated_at)
         VALUES ($1::uuid, $2, 'JSON_FILE', $3::jsonb, 'HEALTH_API', now(), now())`,
        uuid(900 + n),
        name,
        JSON.stringify({ fileUrl })
      );
    }
    for (const [i, made] of MADE.entries()) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO aed_locations (id, city_name, admin_level_1, street_name, created_at, updated_at)
         VALUES ($1::uuid, $2, $3, $4, now(), now())`,
        uuid(100 + i),
        made.city,
        made.region ?? null,
        made.street ?? null
      );
      await prisma.$executeRawUnsafe(
        `INSERT INTO aeds (id, name, country_code, status, publication_mode, location_id,
           latitude, longitude, data_source_id, created_at, updated_at)
         VALUES ($1::uuid, $2, $3, 'PUBLISHED', 'LOCATION_ONLY', $4::uuid, $5, $6, $7::uuid, now(), now())`,
        uuid(i),
        `Ensayo de lugares ${i}`,
        made.country ?? "ES",
        uuid(100 + i),
        made.point?.[0] ?? null,
        made.point?.[1] ?? null,
        made.source ? uuid(900 + made.source) : null
      );
    }
  });

  it("shouldPlaceByRegionThenSourceAndReadBackExactlyTheSameRecords", async () => {
    const { getPlaceIndex, getCitySummary, getCityAedIds } = await import("@/lib/places-data");
    const index = await getPlaceIndex();
    const city = (country: string, region: string, slug: string) =>
      index.get(country)!.regions.get(region)!.cities.get(slug)!;
    const idsOf = async (place: ReturnType<typeof city>) =>
      (await getCityAedIds(place, 0, 50)).sort();

    const castilla = city("ES", "castilla-y-leon", "villaensayo");
    const andalucia = city("ES", "andalucia", "villaensayo");
    const uruguay = city("UY", "ciudadensayo", "ciudadensayo");
    // The French source says nothing about a community: it stays a locality of its own.
    const unplaced = city("ES", "ciudadensayo", "ciudadensayo");

    expect(await idsOf(castilla)).toEqual([uuid(0), uuid(1), uuid(2), uuid(3)]);
    expect(await idsOf(andalucia)).toEqual([uuid(4)]);
    expect(await idsOf(uruguay)).toEqual([uuid(5), uuid(6)]);
    expect(await idsOf(unplaced)).toEqual([uuid(7)]);
    for (const place of [castilla, andalucia, uruguay, unplaced]) {
      expect((await getCitySummary(place)).total).toBe(place.count);
    }
    expect(castilla).toMatchObject({ count: 4, streets: 1, located: 2 });
    expect([41.0, 41.2]).toContain(castilla.lat);
    expect([-4.2, -4.0]).toContain(castilla.lng);
    expect(uruguay).toMatchObject({ lat: -34.9, lng: -56.2 });
    // Configured addresses stay in the database: only their host reaches the cache.
    expect(cached.join()).toContain('"catalogodatos.gub.uy"');
    expect(cached.join()).not.toMatch(/:\/\/|privado|token/i);
  });
});
