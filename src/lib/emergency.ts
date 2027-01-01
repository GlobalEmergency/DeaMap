/**
 * Emergency number of a country, only where an official source was checked:
 * - European Union: https://digital-strategy.ec.europa.eu/en/policies/112
 * - Switzerland: https://www.ch.ch/en/safety-and-justice/emergencies-and-danger
 * - Uruguay: https://www.gub.uy/ministerio-salud-publica/comunicacion/noticias/saber-reanimar-tambien-es-salvar
 */
import { COUNTRY_BOUNDS } from "./country-bounds";

const EUROPEAN_UNION =
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE".split(" ");

const NUMBERS = new Map<string, string>([
  ...EUROPEAN_UNION.map((code): [string, string] => [code, "112"]),
  ["CH", "112"],
  ["UY", "911"],
]);

/** The emergency number of a country, or null when it was not checked. */
export const emergencyNumber = (countryCode?: string): string | null =>
  NUMBERS.get(countryCode ?? "") ?? null;

/** For general texts that are not about one country. */
export const EMERGENCY_NUMBERS_TEXT = "112 en España y el resto de la UE, 911 en Uruguay";

/** "llama al 112", or the general wording when the number of the country was not checked. */
export function emergencyCall(countryCode?: string): string {
  const number = emergencyNumber(countryCode);
  return number ? `llama al ${number}` : "llama al número de emergencias de tu zona";
}

/** What an AED record says about where it is. */
export interface RecordPlace {
  countryCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** Whether the point falls in the rough box of a country. */
export function isPointIn(country: "ES" | "UY", { latitude, longitude }: RecordPlace): boolean {
  if (latitude == null || longitude == null) return false;
  const [south, north, west, east] = COUNTRY_BOUNDS.get(country)!;
  return latitude >= south && latitude <= north && longitude >= west && longitude <= east;
}

/**
 * Country an AED takes its emergency number from. The same rule on the server and in the browser,
 * which has no data source:
 * 1. A country code other than ES is taken as it is.
 * 2. Marked ES or without a code, it is Uruguayan when its point is in Uruguay, or when its source
 *    is Uruguayan and the point is not in Spain.
 * 3. Otherwise it is Spanish, also when the source could not be read.
 *
 * Accepted limits:
 * - The box of Uruguay takes in parts of Argentina (Buenos Aires among them) and Brazil, where there
 *   are no records today.
 * - A Uruguayan record marked ES and without a point shows 112 when the server cannot read its
 *   source, or the record itself, at that moment. 112 is also an emergency number in Uruguay:
 *   https://www.impo.com.uy/bases/resoluciones/765-2015
 */
export function countryFromRecord(place: RecordPlace, sourceCountry?: string): string {
  const code = place.countryCode?.toUpperCase();
  if (code && code !== "ES") return code;
  if (isPointIn("UY", place)) return "UY";
  return sourceCountry === "UY" && !isPointIn("ES", place) ? "UY" : "ES";
}
