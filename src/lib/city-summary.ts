/** What a city page may tell about its published AEDs, as totals only. */

import { originOf } from "./data-origins";
import type { CityPlace } from "./places";
import { toSlug } from "./provinces";

/** AEDs grouped by the few public traits the page summarizes. */
export interface CitySummaryRow {
  district_name: string | null;
  postal_code: string | null;
  /** Only filled for publication modes that make the establishment type public. */
  type: string | null;
  source_host: string | null;
  source_name?: string | null;
  /** Whether the records came from a data source. */
  imported?: boolean;
  count: number;
}

export interface Tally {
  name: string;
  count: number;
}

export interface CitySummary {
  total: number;
  districts: Tally[];
  postalCodes: Tally[];
  types: Tally[];
  /** AEDs whose establishment type is public. */
  typed: number;
  /** AEDs that came from any data source. */
  imported: number;
  origins: Tally[];
}

const TOP = 3;

function tally<T extends { count: number }>(rows: T[], name: (row: T) => string | null): Tally[] {
  const totals = new Map<string, Tally>();
  for (const row of rows) {
    const value = name(row)?.trim();
    if (!value) continue;
    const key = value.toLowerCase();
    const entry = totals.get(key) ?? { name: value, count: 0 };
    entry.count += row.count;
    totals.set(key, entry);
  }
  return [...totals.values()].sort(
    (a, b) => b.count - a.count || a.name.localeCompare(b.name, "es")
  );
}

export const totalOf = (tallies: Tally[]) => tallies.reduce((sum, t) => sum + t.count, 0);

const sentenceCase = ({ name, count }: Tally): Tally => {
  const shown = name === name.toUpperCase() ? name.toLowerCase() : name;
  return { name: shown.charAt(0).toUpperCase() + shown.slice(1), count };
};

export function summarizeCity(rows: CitySummaryRow[]): CitySummary {
  const types = tally(rows, (row) => row.type);
  return {
    total: rows.reduce((sum, row) => sum + row.count, 0),
    districts: tally(rows, (row) => row.district_name),
    postalCodes: tally(rows, (row) => row.postal_code),
    types: types.slice(0, TOP).map(sentenceCase),
    typed: totalOf(types),
    imported: rows.reduce((sum, row) => sum + (row.imported ? row.count : 0), 0),
    origins: tally(rows, (row) => originOf(row.source_host, row.source_name)?.label ?? null),
  };
}

/**
 * The 21 districts of Madrid by code, as listed in the municipal organisation rules
 * (https://www.boe.es/biblioteca_juridica/codigos/pdf/329_Normativa_del_Ayuntamiento_de_Madrid.pdf).
 */
const MADRID_DISTRICTS = (
  "Centro|Arganzuela|Retiro|Salamanca|Chamartín|Tetuán|Chamberí|Fuencarral-El Pardo|" +
  "Moncloa-Aravaca|Latina|Carabanchel|Usera|Puente de Vallecas|Moratalaz|Ciudad Lineal|" +
  "Hortaleza|Villaverde|Villa de Vallecas|Vicálvaro|San Blas-Canillejas|Barajas"
).split("|");

type DistrictCity = Pick<CityPlace, "countryCode" | "regionSlug" | "slug" | "name" | "keys">;

/** The district as shown, or null when the stored value says nothing (a code, the city itself). */
export function districtName(raw: string | null | undefined, city: DistrictCity): string | null {
  const value = raw?.trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) {
    const madrid =
      city.countryCode === "ES" &&
      city.regionSlug === "comunidad-de-madrid" &&
      city.slug === "madrid";
    return madrid ? (MADRID_DISTRICTS[Number(value) - 1] ?? null) : null;
  }
  if (!/\p{L}/u.test(value)) return null;
  const own = [city.name, ...city.keys.map((key) => key.c)].map(toSlug);
  return own.includes(toSlug(value)) ? null : value;
}

export const districtTallies = (districts: Tally[], city: DistrictCity): Tally[] =>
  tally(districts, (district) => districtName(district.name, city));

const SPANISH_POSTAL_CODE = /^(0[1-9]|[1-4]\d|5[0-2])\d{3}$/;

export const postalCodeTallies = (codes: Tally[], countryCode: string): Tally[] =>
  codes.filter(({ name }) =>
    countryCode === "ES" ? SPANISH_POSTAL_CODE.test(name) : /\d/.test(name) && !/^0+$/.test(name)
  );
