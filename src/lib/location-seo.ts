/** Titles, descriptions and wording of the location pages. Pure functions. */

import { emergencyCall } from "./emergency";
import { countryFromCode } from "./geography";
import {
  cityPlacePath,
  counted,
  formatNumber,
  type CityPlace,
  type PlaceIndex,
  type RegionPlaces,
} from "./places";

export interface PageMeta {
  title: string;
  description: string;
}

const cities = (count: number) => counted(count, "ciudad", "ciudades");
const published = (count: number) =>
  counted(count, "desfibrilador publicado", "desfibriladores publicados");

/** What the data of a place allows to promise: a map needs coordinates; addresses, streets. */
export interface PlaceData {
  streets: number;
  located: number;
}

const offered = ({ streets, located }: PlaceData, count: number) =>
  [
    located > 0 ? "mapa" : null,
    streets > 0 ? (count === 1 ? "dirección" : "direcciones") : null,
  ].filter(Boolean);

const withOffer = (data: PlaceData, count: number) => {
  const parts = offered(data, count);
  return parts.length ? `, con ${parts.join(" y ")}` : "";
};

export function cityMeta(
  label: string,
  city: PlaceData & { countryCode: string },
  count: number,
  page: number,
  pages: number
): PageMeta {
  const head = `Desfibriladores en ${label}: ${formatNumber(count)} DEA`;
  if (page > 1) {
    return {
      title: `${head}, página ${page} de ${pages}`,
      description: `Página ${page} de ${pages} de los ${published(count)} en DeaMap en ${label}${withOffer(city, count)}.`,
    };
  }
  const parts = offered(city, count);
  const call = emergencyCall(city.countryCode);
  return {
    title: parts.length ? `${head}, ${parts.join(" y ")}` : head,
    description: `Dónde hay un DEA en ${label}: ${published(count)} en DeaMap${withOffer(city, count)}. En una emergencia, ${call}.`,
  };
}

export function regionMeta(
  label: string,
  data: PlaceData,
  count: number,
  cityCount: number
): PageMeta {
  if (count === 0) {
    return {
      title: `Desfibriladores en ${label}: mapa de DEA`,
      description: `Todavía no hay desfibriladores publicados en DeaMap en ${label}. Añade uno o busca el más cercano en el mapa.`,
    };
  }
  const parts = [
    data.located > 0 ? "el mapa" : null,
    data.streets > 0 ? "las direcciones" : null,
  ].filter(Boolean);
  const consult = parts.length ? ` y consulta ${parts.join(" y ")}` : "";
  return {
    title: `Desfibriladores en ${label}: ${formatNumber(count)} DEA en ${cities(cityCount)}`,
    description: `Dónde hay un DEA en ${label}: ${published(count)} en DeaMap en ${cities(cityCount)}. Busca tu localidad${consult}.`,
  };
}

export function countryMeta(
  name: string,
  data: PlaceData,
  count: number,
  communities: number,
  cityCount: number,
  spain: boolean
): PageMeta {
  const regions = spain
    ? counted(communities, "comunidad autónoma", "comunidades autónomas")
    : counted(communities, "región", "regiones");
  const where = communities ? `${regions} y ${cities(cityCount)}` : cities(cityCount);
  return {
    title: `Desfibriladores en ${name}: ${formatNumber(count)} DEA${data.located > 0 ? " y mapa" : ""}`,
    description: `Dónde hay un DEA en ${name}: ${published(count)} en DeaMap, en ${where}${withOffer(data, count)}.`,
  };
}

export function directoryMeta(data: PlaceData, count: number, countries: number): PageMeta {
  const inCountries = counted(countries, "país", "países");
  const head = data.located > 0 ? "Mapa de desfibriladores" : "Desfibriladores";
  return {
    title: `${head}: ${formatNumber(count)} DEA en ${inCountries}`,
    description: `Dónde hay un DEA: ${published(count)} en DeaMap en ${inCountries}, por país, región y ciudad${withOffer(data, count)}.`,
  };
}

interface Namesakes {
  /** For each shared city name, the city that goes by it alone. */
  cities: Map<string, CityPlace>;
  regions: Set<string>;
}

const repeatedNames = new WeakMap<PlaceIndex, Namesakes>();

const repeated = (names: string[]) => new Set(names.filter((name, i) => names.indexOf(name) !== i));

/** The one with most AEDs; on a tie, the first address. */
function mainNamesakes(cities: CityPlace[]) {
  const shared = repeated(cities.map((city) => city.name));
  const main = new Map<string, CityPlace>();
  for (const city of cities) {
    if (!shared.has(city.name)) continue;
    const best = main.get(city.name);
    const ahead =
      !best ||
      city.count > best.count ||
      (city.count === best.count && cityPlacePath(city) < cityPlacePath(best));
    if (ahead) main.set(city.name, city);
  }
  return main;
}

function namesakes(index: PlaceIndex) {
  let found = repeatedNames.get(index);
  if (!found) {
    const regions = [...index.values()].flatMap((country) => [...country.regions.values()]);
    found = {
      cities: mainNamesakes(regions.flatMap((region) => [...region.cities.values()])),
      regions: repeated(regions.filter((r) => r.primary).map((r) => r.name)),
    };
    repeatedNames.set(index, found);
  }
  return found;
}

/** The city name; with its region when a larger city shares the name. */
export function cityLabel(index: PlaceIndex, city: CityPlace): string {
  const main = namesakes(index).cities.get(city.name);
  if (!main || main === city) return city.name;
  const region = index.get(city.countryCode)!.regions.get(city.regionSlug)!;
  const country = countryFromCode(city.countryCode).name;
  if (!region.primary) return `${city.name} (${country})`;
  const twin = [...index.values()].some(
    (other) =>
      other.code !== city.countryCode &&
      [...other.regions.values()].some(
        (r) => r.name === region.name && [...r.cities.values()].some((c) => c.name === city.name)
      )
  );
  return `${city.name} (${twin ? `${region.name}, ${country}` : region.name})`;
}

export function regionLabel(index: PlaceIndex, countryCode: string, region: RegionPlaces): string {
  return namesakes(index).regions.has(region.name)
    ? `${region.name} (${countryFromCode(countryCode).name})`
    : region.name;
}

const longDate = new Intl.DateTimeFormat("es-ES", { dateStyle: "long", timeZone: "Europe/Madrid" });

export const formatDate = (iso: string | null): string | null =>
  iso ? longDate.format(new Date(iso)) : null;
