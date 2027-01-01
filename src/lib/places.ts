/**
 * Index of the places that have published AEDs: country → region → city, addressed by slug.
 * Pure functions: the sitemap and every location page are derived from the same index, so
 * whatever is listed can be opened.
 */

import {
  communityForAdminLevel1,
  communityForIneCode,
  communityPath,
  COMMUNITY_BY_SLUG,
  countryFromCode,
  countryFromSlug,
  countryPath,
  type Community,
  type Country,
} from "./geography";
import { effectiveCountry, originOf } from "./data-origins";
import { PROVINCE_BY_SLUG, toSlug } from "./provinces";

export const PLACES_TAG = "places";

/** One group of published AEDs sharing country, region, province code and city spelling. */
export interface PlaceRow {
  country_code: string;
  admin_level_1: string | null;
  ine_code: string | null;
  city_name: string;
  count: number;
  updated_at: string | null;
  /** AEDs with a recorded verification. */
  verified?: number;
  /** Median position of the AEDs of the group. */
  lat?: number | null;
  lng?: number | null;
  /** AEDs with a street in their address, and with usable coordinates. */
  streets?: number;
  located?: number;
  /** Data source, only filled for records without a region. */
  source_id?: string | null;
  source_host?: string | null;
  source_name?: string | null;
}

/**
 * Identifies the database rows of a city: recorded country, spelling, region and, without region,
 * province code and data source.
 */
export interface PlaceKey {
  o: string;
  c: string;
  a: string | null;
  i: string | null;
  s: string | null;
}

export interface CityPlace {
  countryCode: string;
  regionSlug: string;
  slug: string;
  name: string;
  count: number;
  updatedAt: string | null;
  keys: PlaceKey[];
  nameKey: string;
  verified: number;
  streets: number;
  located: number;
  lat: number | null;
  lng: number | null;
  /** Province code of the largest group, when the records carry one. */
  province: string | null;
}

export interface RegionPlaces {
  slug: string;
  name: string;
  /** False for localities whose region is unknown: they are not a community or region. */
  primary: boolean;
  cities: Map<string, CityPlace>;
  total: number;
  /** Addresses of other spellings of a city, pointing to the one that lists them all. */
  aliases: Map<string, string>;
}

export interface CountryPlaces {
  code: string;
  regions: Map<string, RegionPlaces>;
}

export type PlaceIndex = Map<string, CountryPlaces>;

/** Official two-language names whose halves are the same place. */
const BILINGUAL_NAMES: [string, string][] = [
  ["agurain", "salvatierra"],
  ["arrasate", "mondragon"],
  ["donostia", "sansebastian"],
  ["laudio", "llodio"],
  ["urduna", "orduna"],
];

/** Provinces whose capital has the same name as the province. */
const NAMESAKE_CAPITALS = new Set(
  (
    "a-coruna albacete alicante almeria avila badajoz barcelona burgos caceres cadiz ceuta " +
    "ciudad-real cordoba cuenca girona granada guadalajara huelva huesca jaen leon lleida lugo " +
    "madrid malaga melilla murcia ourense palencia pontevedra salamanca santa-cruz-de-tenerife " +
    "segovia sevilla soria tarragona teruel toledo valencia valladolid zamora zaragoza"
  ).split(" ")
);

/** Other spellings of a community that may appear in addresses. */
const REGION_SLUG_ALIASES: Record<string, string> = {
  "comunitat-valenciana": "comunidad-valenciana",
  "illes-balears": "islas-baleares",
};

// --- Visible names ---

const LOWERCASE_WORDS = new Set("de del en la las los el les y i e da do das dos".split(" "));
const DOTTED_INITIALS = /^(\p{L}\.){2,}\p{L}?$/u;
const TRAILING_ARTICLE =
  /^([^,(]+?)\s*(?:\(\s*(el|la|los|las|lo|a|o|as|os|l'|els|les|es|sa|ses|s')\s*\)|,\s*(el|la|los|las|lo|a|o|as|os|l'|els|les|es|sa|ses|s'))$/i;

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

function titleCase(name: string): string {
  let first = true;
  return name
    .toLowerCase()
    .split(/(\s+|-|\/|\()/)
    .map((token, i) => {
      if (i % 2 === 1) {
        if (token === "/" || token === "(") first = true;
        return token;
      }
      if (!token) return token;
      if (DOTTED_INITIALS.test(token)) return token.toUpperCase();
      // "San Ildefonso o La Granja": the "o" joins two names.
      if (token === "o" && !first) {
        first = true;
        return token;
      }
      const isFirst = first;
      first = false;
      const elided = /^([dls]['’])(.+)$/.exec(token);
      if (elided) {
        return (isFirst ? capitalize(elided[1]) : elided[1]) + capitalize(elided[2]);
      }
      return !isFirst && LOWERCASE_WORDS.has(token) ? token : capitalize(token);
    })
    .join("");
}

const isAllCaps = (name: string) => /\p{Lu}/u.test(name) && name === name.toUpperCase();

/** "BAÑEZA (LA)" → "La Bañeza". Never adds accents. */
export function displayName(raw: string): string {
  const name = raw.trim();
  const match = TRAILING_ARTICLE.exec(name);
  const base = match ? match[1] : name;
  const article = match?.[2] ?? match?.[3];
  const allCaps = isAllCaps(base);
  const shown = allCaps ? titleCase(base) : base;
  if (!article) return shown;
  const lead = capitalize(article.toLowerCase());
  return lead.endsWith("'") ? `${lead}${shown}` : `${lead} ${shown}`;
}

const accentCount = (name: string) => name.normalize("NFD").match(/[\u0300-\u036f]/g)?.length ?? 0;

/** The best spelling among the real variants (or the province name, which is authoritative). */
function chooseName(variants: Map<string, number>, regionSlug: string): string {
  const ranked = [...variants].map(([raw, count]) => ({
    name: displayName(raw),
    natural: !isAllCaps(raw.trim()),
    count,
  }));
  ranked.sort(
    (a, b) =>
      accentCount(b.name) - accentCount(a.name) ||
      Number(b.natural) - Number(a.natural) ||
      b.count - a.count ||
      a.name.localeCompare(b.name, "es")
  );
  const best = ranked[0].name;
  const province = PROVINCE_BY_SLUG.get(toSlug(best));
  return province && toSlug(province.community) === regionSlug ? province.name : best;
}

/** Same locality however it is written: article order, spaces, hyphens or apostrophes. */
const nameKey = (raw: string) => toSlug(displayName(raw)).replaceAll("-", "");

// --- Index ---

interface Placement {
  row: PlaceRow;
  citySlug: string;
  regionSlug: string;
  regionName: string | null;
  primary: boolean;
  /** Country where it is listed, which the data source may correct. */
  code: string;
}

const hasLetters = (slug: string) => /[a-z0-9]/.test(slug);

const sourceOf = (row: PlaceRow) =>
  row.admin_level_1 ? null : originOf(row.source_host, row.source_name);

/** Only records without a region: Uruguayan data marked as Spanish belongs to Uruguay. */
const countryCodeOf = (row: PlaceRow) =>
  effectiveCountry(row.country_code, row.admin_level_1, row.source_host, row.source_name);

/** Region of the record, else that of its data source, else that of its province code. */
function spanishCommunity(row: PlaceRow): Community | undefined {
  if (row.admin_level_1) return communityForAdminLevel1(row.admin_level_1);
  const covered = sourceOf(row)?.community;
  if (covered) return COMMUNITY_BY_SLUG.get(covered);
  return row.ine_code ? communityForIneCode(row.ine_code) : undefined;
}

/** Region of every row. Rows without a known region are settled in a second pass. */
function placeRows(rows: PlaceRow[]): Placement[] {
  const placed: Placement[] = [];
  const pending: { row: PlaceRow; citySlug: string; code: string }[] = [];
  const communitiesBySlug = new Map<string, Set<Community>>();

  for (const row of rows) {
    const citySlug = toSlug(row.city_name);
    if (!hasLetters(citySlug)) continue;
    const code = countryCodeOf(row);
    const spain = code === "ES";
    const community = spain ? spanishCommunity(row) : undefined;
    const admin = row.admin_level_1;

    if (community) {
      const known = communitiesBySlug.get(citySlug) ?? new Set<Community>();
      communitiesBySlug.set(citySlug, known.add(community));
      placed.push({
        row,
        citySlug,
        regionSlug: community.slug,
        regionName: community.name,
        primary: true,
        code,
      });
    } else if (admin && hasLetters(toSlug(admin))) {
      placed.push({
        row,
        citySlug,
        regionSlug: toSlug(admin),
        regionName: admin,
        primary: !spain,
        code,
      });
    } else {
      pending.push({ row, citySlug, code });
    }
  }

  for (const { row, citySlug, code } of pending) {
    let community: Community | undefined;
    let regionSlug = citySlug;
    if (code === "ES") {
      const province = NAMESAKE_CAPITALS.has(citySlug) ? PROVINCE_BY_SLUG.get(citySlug) : undefined;
      const known = communitiesBySlug.get(citySlug);
      // A locality named like a community shares its address, so it gets one of its own. The name
      // alone says nothing about where it is.
      const namesake = COMMUNITY_BY_SLUG.get(REGION_SLUG_ALIASES[citySlug] ?? citySlug);
      community = province
        ? communityForIneCode(province.ineCode)
        : known?.size === 1
          ? [...known][0]
          : undefined;
      if (namesake) regionSlug = `${citySlug}-localidad`;
    }
    placed.push({
      row,
      citySlug,
      regionSlug: community?.slug ?? regionSlug,
      regionName: community?.name ?? null,
      primary: Boolean(community),
      code,
    });
  }
  return placed;
}

export const latest = (a: string | null, b: string | null) => (!a || (b && b > a) ? b : a);

export function buildPlaceIndex(rows: PlaceRow[]): PlaceIndex {
  const index: PlaceIndex = new Map();
  const variants = new Map<CityPlace, Map<string, number>>();
  // Size of the group each city takes its position and province from.
  const weights = new Map<CityPlace, { point: number; province: number }>();
  // Primary placements first, so that a region keeps its own name and status.
  const placements = placeRows(rows).sort((a, b) => Number(b.primary) - Number(a.primary));

  for (const { row, citySlug, regionSlug, regionName, primary, code } of placements) {
    const country = index.get(code) ?? { code, regions: new Map<string, RegionPlaces>() };
    index.set(code, country);

    const region = country.regions.get(regionSlug) ?? {
      slug: regionSlug,
      name: regionName ?? "",
      primary,
      cities: new Map<string, CityPlace>(),
      total: 0,
      aliases: new Map<string, string>(),
    };
    country.regions.set(regionSlug, region);

    const city = region.cities.get(citySlug) ?? {
      countryCode: code,
      regionSlug,
      slug: citySlug,
      name: "",
      count: 0,
      updatedAt: null,
      keys: [],
      nameKey: "",
      verified: 0,
      streets: 0,
      located: 0,
      lat: null,
      lng: null,
      province: null,
    };
    region.cities.set(citySlug, city);

    region.total += row.count;
    city.count += row.count;
    city.updatedAt = latest(city.updatedAt, row.updated_at);
    city.verified += row.verified ?? 0;
    city.streets += row.streets ?? 0;
    city.located += row.located ?? 0;
    const weight = weights.get(city) ?? { point: 0, province: 0 };
    weights.set(city, weight);
    const points = row.located ?? row.count;
    if (row.lat != null && row.lng != null && points > weight.point) {
      Object.assign(city, { lat: row.lat, lng: row.lng });
      weight.point = points;
    }
    if (row.ine_code && row.count > weight.province) {
      city.province = row.ine_code;
      weight.province = row.count;
    }
    const key: PlaceKey = {
      o: row.country_code,
      c: row.city_name,
      a: row.admin_level_1,
      i: row.admin_level_1 ? null : row.ine_code,
      s: row.admin_level_1 ? null : (row.source_id ?? null),
    };
    const same = (k: PlaceKey) =>
      k.o === key.o && k.c === key.c && k.a === key.a && k.i === key.i && k.s === key.s;
    if (!city.keys.some(same)) {
      city.keys.push(key);
    }
    const names = variants.get(city) ?? new Map<string, number>();
    variants.set(city, names.set(row.city_name, (names.get(row.city_name) ?? 0) + row.count));
  }

  for (const country of index.values()) {
    for (const region of country.regions.values()) {
      mergeSpellings(region, variants);
      for (const city of region.cities.values()) {
        city.name = chooseName(variants.get(city)!, city.regionSlug);
      }
      region.name ||= citiesOf(region)[0].name;
    }
  }
  return index;
}

const byCount = (a: CityPlace, b: CityPlace) =>
  b.count - a.count || a.name.localeCompare(b.name, "es");

const mainName = (names: Map<string, number>) => [...names].sort((a, b) => b[1] - a[1])[0][0];

/**
 * Within a region, cities with the same name are one: the same words in another order
 * ("Rozas de Madrid, Las") or an official bilingual name next to one of its halves
 * ("Laudio/Llodio" and "Laudio"). The address with most AEDs stays; the others lead to it.
 */
function mergeSpellings(region: RegionPlaces, variants: Map<CityPlace, Map<string, number>>) {
  const byName = new Map<string, CityPlace>();
  const join = (from: CityPlace, to: CityPlace) => {
    const [kept, merged] = byCount(to, from) <= 0 ? [to, from] : [from, to];
    kept.count += merged.count;
    kept.verified += merged.verified;
    kept.streets += merged.streets;
    kept.located += merged.located;
    if (kept.lat === null) Object.assign(kept, { lat: merged.lat, lng: merged.lng });
    kept.province ??= merged.province;
    kept.updatedAt = latest(kept.updatedAt, merged.updatedAt);
    kept.keys.push(...merged.keys);
    for (const [name, count] of variants.get(merged)!) variants.get(kept)!.set(name, count);
    region.cities.delete(merged.slug);
    region.aliases.set(merged.slug, kept.slug);
    for (const [alias, slug] of region.aliases) {
      if (slug === merged.slug) region.aliases.set(alias, kept.slug);
    }
    for (const [key, city] of byName) if (city === merged) byName.set(key, kept);
    return kept;
  };

  for (const city of [...region.cities.values()]) {
    city.nameKey = nameKey(mainName(variants.get(city)!));
    const same = byName.get(city.nameKey);
    byName.set(city.nameKey, same ? join(city, same) : city);
  }
  for (const city of [...region.cities.values()]) {
    const name = mainName(variants.get(city)!);
    if (!name.includes("/")) continue;
    const keys = name.split("/").map(nameKey);
    const known = BILINGUAL_NAMES.some((pair) => pair.every((half) => keys.includes(half)));
    if (!known || keys.length !== 2) continue;
    const halves = keys.flatMap((key) => byName.get(key) ?? []);
    // With both halves listed on their own there is no telling which one this is.
    if (halves.length === 1 && halves[0] !== city) join(city, halves[0]);
  }
}

const findCity = (region: RegionPlaces, slug: string) =>
  region.cities.get(slug) ?? region.cities.get(region.aliases.get(slug) ?? "");

/** The figures every page shows for a country: a locality name counts once, wherever it is. */
export function countryTotals(country: CountryPlaces) {
  const regions = [...country.regions.values()];
  const names = regions.flatMap((region) => [...region.cities.values()].map((c) => c.nameKey));
  return {
    aeds: regions.reduce((sum, region) => sum + region.total, 0),
    communities: regions.filter((region) => region.primary).length,
    cities: new Set(names).size,
  };
}

const numbers = new Intl.NumberFormat("es-ES", { useGrouping: "always" });

export const formatNumber = (value: number): string => numbers.format(value);

/** "1 ciudad", "2.379 ciudades". */
export const counted = (value: number, one: string, many: string): string =>
  `${formatNumber(value)} ${value === 1 ? one : many}`;

export const citiesOf = (region: RegionPlaces): CityPlace[] =>
  [...region.cities.values()].sort(byCount);

/** Streets and coordinates of a group of cities, for what its page may promise. */
export const placeData = (cities: CityPlace[]) => ({
  streets: cities.reduce((sum, city) => sum + city.streets, 0),
  located: cities.reduce((sum, city) => sum + city.located, 0),
});

export const regionsOf = (country: CountryPlaces): RegionPlaces[] =>
  [...country.regions.values()].sort(
    (a, b) => b.total - a.total || a.name.localeCompare(b.name, "es")
  );

/**
 * The only way to build a city address: from the slugs of the index, never from a visible name
 * ("Las Rozas de Madrid" is shown for the address of "Rozas de Madrid, Las").
 */
export const cityPlacePath = (city: CityPlace): string =>
  `/locations/${countryFromCode(city.countryCode).slug}/${city.regionSlug}/${city.slug}`;

/** A `?page=` value: anything that is not a positive whole number means the first page. */
export const pageNumber = (value: string | string[] | undefined): number =>
  typeof value === "string" && /^[1-9]\d*$/.test(value) ? Number(value) : 1;

/** Redirect target keeping the page number, and no other parameter, when it leads to a city. */
export const withPage = (to: string, value: string | string[] | undefined): string =>
  to.split("/").length === 5 && pageNumber(value) > 1 ? `${to}?page=${value}` : to;

// --- Addresses ---

type Missing = { type: "notfound" } | { type: "redirect"; to: string };
export type CountryResolution = Missing | { type: "ok"; country: Country };
export type RegionResolution =
  | Missing
  | { type: "ok"; country: Country; region: RegionPlaces; path: string };
export type CityResolution =
  | Missing
  | { type: "ok"; country: Country; region: RegionPlaces; city: CityPlace; path: string };

const NOT_FOUND: Missing = { type: "notfound" };
const redirect = (to: string): Missing => ({ type: "redirect", to });

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

const slugOf = (segment: string) => toSlug(decode(segment));

function findCountry(index: PlaceIndex, segment: string): Country | undefined {
  const slug = slugOf(segment);
  return (
    countryFromSlug(slug) ??
    [...index.keys()].map(countryFromCode).find((country) => country.slug === slug)
  );
}

/** Listed in the country, or recorded there and listed elsewhere because of its data source. */
const belongsTo = (city: CityPlace, countryCode: string) =>
  city.countryCode === countryCode || city.keys.some((key) => key.o === countryCode);

/** Where a city that is not at the requested address lives: same country first, then largest. */
function bestCity(index: PlaceIndex, slug: string, countryCode: string): CityPlace | undefined {
  const capital = NAMESAKE_CAPITALS.has(slug) ? PROVINCE_BY_SLUG.get(slug) : undefined;
  const capitalRegion = capital && toSlug(capital.community);
  const rank = (city: CityPlace) =>
    (belongsTo(city, countryCode) ? 2 : 0) +
    (city.countryCode === "ES" && city.regionSlug === capitalRegion ? 1 : 0);

  return [...index.values()]
    .flatMap((country) =>
      [...country.regions.values()].flatMap((region) => findCity(region, slug) ?? [])
    )
    .sort((a, b) => rank(b) - rank(a) || byCount(a, b))[0];
}

/** /locations/[country]; unknown countries are legacy city addresses. */
export function resolveCountryPage(index: PlaceIndex, countrySeg: string): CountryResolution {
  const country = findCountry(index, countrySeg);
  if (country) {
    return country.slug === countrySeg ? { type: "ok", country } : redirect(countryPath(country));
  }
  const city = bestCity(index, slugOf(countrySeg), "ES");
  return city ? redirect(cityPlacePath(city)) : NOT_FOUND;
}

export function resolveRegionPage(
  index: PlaceIndex,
  countrySeg: string,
  regionSeg: string
): RegionResolution {
  const country = findCountry(index, countrySeg);
  if (!country) return NOT_FOUND;

  const requested = slugOf(regionSeg);
  const slug = REGION_SLUG_ALIASES[requested] ?? requested;
  const community = COMMUNITY_BY_SLUG.get(slug);
  let region = index.get(country.code)?.regions.get(slug);
  // Communities without data keep their (empty) page.
  if (!region && community && country.code === "ES") {
    region = {
      slug,
      name: community.name,
      primary: true,
      cities: new Map(),
      total: 0,
      aliases: new Map(),
    };
  }

  if (region) {
    // A locality without region has a single page: that of its city.
    if (!region.primary && region.cities.size === 1) {
      return redirect(cityPlacePath(citiesOf(region)[0]));
    }
    const path = communityPath(country.slug, region.slug);
    return country.slug === countrySeg && region.slug === regionSeg
      ? { type: "ok", country, region, path }
      : redirect(path);
  }
  if (community) return redirect(communityPath("spain", slug));

  const city = bestCity(index, slug, country.code);
  return city && belongsTo(city, country.code) ? redirect(cityPlacePath(city)) : NOT_FOUND;
}

export function resolveCityPage(
  index: PlaceIndex,
  countrySeg: string,
  regionSeg: string,
  citySeg: string
): CityResolution {
  const country = findCountry(index, countrySeg);
  if (!country) return NOT_FOUND;

  const requested = slugOf(regionSeg);
  const regionSlug = REGION_SLUG_ALIASES[requested] ?? requested;
  const citySlug = slugOf(citySeg);
  const regions = index.get(country.code)?.regions;
  const region = regions?.get(regionSlug);
  const city = region && findCity(region, citySlug);

  if (region && city) {
    const path = cityPlacePath(city);
    const canonical =
      country.slug === countrySeg && region.slug === regionSeg && city.slug === citySeg;
    return canonical ? { type: "ok", country, region, city, path } : redirect(path);
  }

  // The region segment must mean something: a community, a region or a former locality page.
  const namesake = () => bestCity(index, regionSlug, country.code);
  const knownRegion =
    region ??
    (COMMUNITY_BY_SLUG.has(regionSlug) ||
      [namesake()].some((found) => found && belongsTo(found, country.code)));
  const elsewhere = knownRegion ? bestCity(index, citySlug, country.code) : undefined;
  return elsewhere ? redirect(cityPlacePath(elsewhere)) : NOT_FOUND;
}
