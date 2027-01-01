/**
 * Database side of the place index. Errors are never caught here: a failed query must not be
 * cached nor rendered as an empty or missing page.
 */

import { unstable_cache } from "next/cache";
import { connection } from "next/server";
import { cache } from "react";

import { Prisma } from "@/generated/client/client";
import { prisma } from "@/lib/db";
import { readWithRetry } from "@/lib/db-retry";
import { summarizeCity, type CitySummaryRow } from "@/lib/city-summary";
import { COUNTRY_BOUNDS } from "@/lib/country-bounds";
import { URUGUAY_HOST } from "@/lib/data-origins";
import { buildPlaceIndex, PLACES_TAG, type CityPlace, type PlaceRow } from "@/lib/places";

const PROVINCE_CODE = Prisma.sql`COALESCE(LEFT(NULLIF(l.city_code, ''), 2), LEFT(NULLIF(l.postal_code, ''), 2))`;

const PUBLISHED = Prisma.sql`a.status = 'PUBLISHED' AND a.publication_mode != 'NONE'`;

const ADMIN = Prisma.sql`NULLIF(l.admin_level_1, '')`;
/** Only the host of the configured address is ever read, in lower case. */
const SOURCE_HOST = Prisma.sql`lower(substring(COALESCE(s.config->>'fileUrl', s.config->>'apiEndpoint')
  from '^[A-Za-z]+://(?:[^/?#]*@)?([^/?#:@]+)'))`;

/** A complete pair, not (0, 0) and not outside its country when that can be told. */
function usablePoint() {
  const country = Prisma.sql`(CASE WHEN a.country_code = 'ES' AND ${ADMIN} IS NULL AND ${SOURCE_HOST} = ${URUGUAY_HOST} THEN 'UY' ELSE a.country_code END)`;
  const inside = [...COUNTRY_BOUNDS].map(
    ([code, [south, north, west, east]]) => Prisma.sql`
      AND (${country} <> ${code}
        OR (a.latitude BETWEEN ${south} AND ${north} AND a.longitude BETWEEN ${west} AND ${east}))`
  );
  return Prisma.sql`a.latitude IS NOT NULL AND a.longitude IS NOT NULL
      AND NOT (ABS(a.latitude) < 0.1 AND ABS(a.longitude) < 0.1)
      AND ABS(a.latitude) <= 90 AND ABS(a.longitude) <= 180
      ${Prisma.join(inside, " ")}`;
}

async function queryPlaceRows(): Promise<PlaceRow[]> {
  const point = usablePoint();
  // The source is only read for records without a region: it is what may place them.
  return readWithRetry(() =>
    prisma.$queryRaw<PlaceRow[]>(Prisma.sql`
    SELECT a.country_code,
           ${ADMIN} AS admin_level_1,
           ${PROVINCE_CODE} AS ine_code,
           l.city_name,
           CASE WHEN ${ADMIN} IS NULL THEN s.id::text END AS source_id,
           CASE WHEN ${ADMIN} IS NULL THEN ${SOURCE_HOST} END AS source_host,
           CASE WHEN ${ADMIN} IS NULL THEN s.name END AS source_name,
           COUNT(*)::int AS "count",
           COUNT(a.last_verified_at)::int AS verified,
           COUNT(NULLIF(l.street_name, ''))::int AS streets,
           COUNT(*) FILTER (WHERE ${point})::int AS located,
           percentile_disc(0.5) WITHIN GROUP (ORDER BY a.latitude) FILTER (WHERE ${point}) AS lat,
           percentile_disc(0.5) WITHIN GROUP (ORDER BY a.longitude) FILTER (WHERE ${point}) AS lng,
           to_char(MAX(GREATEST(a.updated_at, l.updated_at)), 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS updated_at
    FROM aeds a
    JOIN aed_locations l ON l.id = a.location_id
    LEFT JOIN external_data_sources s ON s.id = a.data_source_id
    WHERE ${PUBLISHED}
      AND l.city_name IS NOT NULL
      AND l.city_name != ''
    GROUP BY 1, 2, 3, 4, 5, 6, 7
  `)
  );
}

// A few thousand small rows, far below the 2 MB limit of the Next.js data cache.
/** Same tag as the index, so whatever expires it expires the city queries too. */
const CACHE = { tags: [PLACES_TAG], revalidate: 86400 };

const cachedPlaceRows = unstable_cache(queryPlaceRows, ["place-rows-v4"], CACHE);

/**
 * Pages that use the index render on request: the build does not depend on the database, and an
 * ISR page that redirects would send a duplicated Location header (vercel/next.js#82117).
 */
export const getPlaceIndex = cache(async () => {
  await connection();
  return buildPlaceIndex(await cachedPlaceRows());
});

type CityQuery = Pick<CityPlace, "keys">;

/** Exactly the published AEDs counted for the city in the index. */
function cityRows(city: CityQuery, join = Prisma.empty) {
  const names = [...new Set(city.keys.map((k) => k.c))];
  // A city may gather records of another country, moved there by their data source.
  const countries = [...new Set(city.keys.map((k) => k.o))];
  return Prisma.sql`
    FROM aeds a
    JOIN aed_locations l ON l.id = a.location_id
    ${join}
    WHERE ${PUBLISHED}
      AND a.country_code = ANY(${countries})
      AND l.city_name = ANY(${names})
      AND EXISTS (
        SELECT 1
        FROM jsonb_to_recordset(${JSON.stringify(city.keys)}::jsonb)
          AS k(o text, c text, a text, i text, s text)
        WHERE k.o = a.country_code
          AND k.c = l.city_name
          AND k.a IS NOT DISTINCT FROM NULLIF(l.admin_level_1, '')
          AND (k.a IS NOT NULL
            OR (k.i IS NOT DISTINCT FROM ${PROVINCE_CODE}
              AND k.s IS NOT DISTINCT FROM a.data_source_id::text))
      )
  `;
}

async function querySummary(city: CityQuery) {
  const rows = await readWithRetry(() =>
    prisma.$queryRaw<CitySummaryRow[]>(Prisma.sql`
    SELECT l.district_name,
           l.postal_code,
           CASE WHEN a.publication_mode IN ('BASIC_INFO', 'FULL') THEN a.establishment_type END AS type,
           ${SOURCE_HOST} AS source_host,
           s.name AS source_name,
           a.data_source_id IS NOT NULL AS imported,
           COUNT(*)::int AS "count"
    ${cityRows(city, Prisma.sql`LEFT JOIN external_data_sources s ON s.id = a.data_source_id`)}
    GROUP BY 1, 2, 3, 4, 5, 6
  `)
  );
  // Only the totals are cached: a few hundred bytes even for the largest city.
  return summarizeCity(rows);
}

const cachedSummary = unstable_cache(querySummary, ["city-summary-v3"], CACHE);

// Only identifiers are cached. Every visit reads the records again and drops the hidden ones.
const cachedAedIds = unstable_cache(
  async (city: CityQuery, skip: number, take: number) => {
    const rows = await readWithRetry(() =>
      prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT a.id
      ${cityRows(city)}
      ORDER BY l.district_name ASC NULLS LAST, a.name ASC, a.id ASC
      LIMIT ${take} OFFSET ${skip}
    `)
    );
    return rows.map((row) => row.id);
  },
  ["city-aed-ids-v2"],
  CACHE
);

const query = ({ keys }: CityPlace): CityQuery => ({ keys });

export const getCitySummary = cache((city: CityPlace) => cachedSummary(query(city)));

export const getCityAedIds = (city: CityPlace, skip: number, take: number) =>
  cachedAedIds(query(city), skip, take);
