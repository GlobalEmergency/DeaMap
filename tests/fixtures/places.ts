import { readFileSync } from "fs";
import { join } from "path";

import type { PlaceRow } from "@/lib/places";

const value = (field: string) => (field === "NULL" ? null : field);

/** Published places (names and counts only) used to build the location pages. */
export const PLACE_ROWS: PlaceRow[] = readFileSync(join(__dirname, "places.tsv"), "utf8")
  .split("\n")
  .slice(1)
  .filter(Boolean)
  .map((line) => line.split("\t"))
  // Rows without a city name are not places.
  .filter(([, , , city]) => city !== "NULL")
  .map(([country, region, ine, city, count]) => {
    return {
      country_code: country,
      admin_level_1: value(region),
      ine_code: value(ine),
      city_name: city,
      count: Number(count),
      updated_at: null,
    };
  });
