import { readFileSync } from "fs";
import { join } from "path";

import type { PlaceRow } from "@/lib/places";

const value = (field: string) => (field === "NULL" ? null : field);

/**
 * Data sources of the Spanish records without a region, distributed as in the real data. The
 * other records do not carry their source here: it does not change where they are.
 */
const SOURCES: Record<string, { source_id: string; source_host: string }> = {
  JUNTA: { source_id: "junta", source_host: "analisis.datosabiertos.jcyl.es" },
  XUNTA: { source_id: "xunta", source_host: "ficheiros-web.xunta.gal" },
  MSP: { source_id: "msp", source_host: "catalogodatos.gub.uy" },
  GEODAE: { source_id: "geodae", source_host: "tabular-api.data.gouv.fr" },
};

/** Published places (names and counts only) used to build the location pages. */
export const PLACE_ROWS: PlaceRow[] = readFileSync(join(__dirname, "places.tsv"), "utf8")
  .split("\n")
  .slice(1)
  .filter(Boolean)
  .map((line) => line.split("\t"))
  // Rows without a city name are not places.
  .filter(([, , , city]) => city !== "NULL")
  .map(([country, region, ine, city, count, source]) => {
    return {
      country_code: country,
      admin_level_1: value(region),
      ine_code: value(ine),
      city_name: city,
      count: Number(count),
      updated_at: null,
      streets: Number(count),
      located: Number(count),
      ...SOURCES[source],
    };
  });
