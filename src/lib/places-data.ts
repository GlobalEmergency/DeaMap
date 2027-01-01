/**
 * Database side of the place index. Errors are never caught here: a failed query must not be
 * cached nor rendered as an empty or missing page.
 */

import { unstable_cache } from "next/cache";
import { connection } from "next/server";
import { cache } from "react";

import { Prisma } from "@/generated/client/client";
import { prisma } from "@/lib/db";
import { buildPlaceIndex, PLACES_TAG, type CityPlace, type PlaceRow } from "@/lib/places";

const PROVINCE_CODE = Prisma.sql`COALESCE(LEFT(NULLIF(l.city_code, ''), 2), LEFT(NULLIF(l.postal_code, ''), 2))`;

const PUBLISHED = Prisma.sql`a.status = 'PUBLISHED' AND a.publication_mode != 'NONE'`;

async function queryPlaceRows(): Promise<PlaceRow[]> {
  return prisma.$queryRaw<PlaceRow[]>(Prisma.sql`
    SELECT a.country_code,
           NULLIF(l.admin_level_1, '') AS admin_level_1,
           ${PROVINCE_CODE} AS ine_code,
           l.city_name,
           COUNT(*)::int AS "count",
           to_char(MAX(GREATEST(a.updated_at, l.updated_at)), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM aeds a
    JOIN aed_locations l ON l.id = a.location_id
    WHERE ${PUBLISHED}
      AND l.city_name IS NOT NULL
      AND l.city_name != ''
    GROUP BY 1, 2, 3, 4
  `);
}

// A few thousand small rows, far below the 2 MB limit of the Next.js data cache.
const cachedPlaceRows = unstable_cache(queryPlaceRows, ["place-rows-v1"], {
  tags: [PLACES_TAG],
  revalidate: 86400,
});

/**
 * Pages that use the index render on request: the build does not depend on the database, and an
 * ISR page that redirects would send a duplicated Location header (vercel/next.js#82117).
 */
export const getPlaceIndex = cache(async () => {
  await connection();
  return buildPlaceIndex(await cachedPlaceRows());
});

/** Exactly the published AEDs counted for the city in the index. */
function cityRows(city: CityPlace) {
  const names = [...new Set(city.keys.map((k) => k.c))];
  return Prisma.sql`
    FROM aeds a
    JOIN aed_locations l ON l.id = a.location_id
    WHERE ${PUBLISHED}
      AND a.country_code = ${city.countryCode}
      AND l.city_name = ANY(${names})
      AND EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(${JSON.stringify(city.keys)}::jsonb) AS k(c text, a text, i text)
        WHERE k.c = l.city_name
          AND k.a IS NOT DISTINCT FROM NULLIF(l.admin_level_1, '')
          AND (k.a IS NOT NULL OR k.i IS NOT DISTINCT FROM ${PROVINCE_CODE})
      )
  `;
}

export async function getCityDistricts(city: CityPlace) {
  return prisma.$queryRaw<{ district_name: string | null; count: number }[]>(Prisma.sql`
    SELECT l.district_name, COUNT(*)::int AS "count"
    ${cityRows(city)}
    GROUP BY l.district_name
    ORDER BY COUNT(*) DESC
  `);
}

export async function getCityAedIds(city: CityPlace, skip: number, take: number) {
  const rows = await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT a.id
    ${cityRows(city)}
    ORDER BY l.district_name ASC NULLS LAST, a.name ASC, a.id ASC
    LIMIT ${take} OFFSET ${skip}
  `);
  return rows.map((row) => row.id);
}
