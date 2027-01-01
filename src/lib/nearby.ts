/**
 * Localities close to a city, from the coordinates already stored with its AEDs. Each city is
 * placed at the median of its AEDs; points that cannot be right are left out.
 */

import { COUNTRY_BOUNDS } from "./country-bounds";
import { citiesOf, type CityPlace, type PlaceIndex } from "./places";

const MAX_NEARBY = 8;
const RADIUS_KM = 25;
/** Farther than this from the rest of its province, the stored point is taken as wrong. */
const PROVINCE_KM = 220;
const PROVINCE_SAMPLE = 5;

interface Point {
  lat: number;
  lng: number;
}

function distanceKm(a: Point, b: Point): number {
  const rad = Math.PI / 180;
  const half =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(half));
}

const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];

function plausiblePoint(city: CityPlace): Point | null {
  const { lat, lng, countryCode } = city;
  if (lat === null || lng === null || (Math.abs(lat) < 0.1 && Math.abs(lng) < 0.1)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  const bounds = COUNTRY_BOUNDS.get(countryCode);
  if (bounds && (lat < bounds[0] || lat > bounds[1] || lng < bounds[2] || lng > bounds[3])) {
    return null;
  }
  return { lat, lng };
}

type Placed = { city: CityPlace; point: Point };

const placedCities = new WeakMap<PlaceIndex, Map<string, Placed[]>>();

function placed(index: PlaceIndex, countryCode: string): Placed[] {
  const byCountry = placedCities.get(index) ?? new Map<string, Placed[]>();
  placedCities.set(index, byCountry);
  const known = byCountry.get(countryCode);
  if (known) return known;

  const all = [...index.get(countryCode)!.regions.values()].flatMap(citiesOf).flatMap((city) => {
    const point = plausiblePoint(city);
    return point ? [{ city, point }] : [];
  });
  const provinces = new Map<string, Point[]>();
  for (const { city, point } of all) {
    if (!city.province) continue;
    const points = provinces.get(city.province);
    if (points) points.push(point);
    else provinces.set(city.province, [point]);
  }
  const centres = new Map(
    [...provinces]
      .filter(([, points]) => points.length >= PROVINCE_SAMPLE)
      .map(([code, points]) => [
        code,
        { lat: median(points.map((p) => p.lat)), lng: median(points.map((p) => p.lng)) },
      ])
  );
  const reliable = all.filter(({ city, point }) => {
    const centre = city.province ? centres.get(city.province) : undefined;
    return !centre || distanceKm(point, centre) <= PROVINCE_KM;
  });
  byCountry.set(countryCode, reliable);
  return reliable;
}

export function nearbyCities(
  index: PlaceIndex,
  city: CityPlace
): { city: CityPlace; km: number }[] {
  const all = placed(index, city.countryCode);
  const origin = all.find((other) => other.city === city)?.point;
  if (!origin) return [];
  return all
    .filter((other) => other.city !== city)
    .map((other) => ({ city: other.city, km: distanceKm(origin, other.point) }))
    .filter(({ km }) => km <= RADIUS_KM)
    .sort((a, b) => a.km - b.km || a.city.name.localeCompare(b.city.name, "es"))
    .slice(0, MAX_NEARBY);
}
