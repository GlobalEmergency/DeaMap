/** What an AED page may do when the record has no coordinates. */

interface Located {
  latitude?: number | null;
  longitude?: number | null;
  location?: {
    street_type?: string | null;
    street_name?: string | null;
    street_number?: string | null;
    postal_code?: string | null;
    city_name?: string | null;
  } | null;
}

/** 0,0 is what some sources send instead of leaving the point empty. */
export function hasPoint<T extends Located>(
  aed: T
): aed is T & { latitude: number; longitude: number } {
  const { latitude, longitude } = aed;
  return latitude != null && longitude != null && !(latitude === 0 && longitude === 0);
}

/** Where a map should lead: the point, else the address if it names a street. */
export function mapDestination(aed: Located): string | null {
  if (hasPoint(aed)) return `${aed.latitude},${aed.longitude}`;
  const { location } = aed;
  if (!location?.street_name?.trim()) return null;

  const street = [location.street_type, location.street_name, location.street_number];
  const town = [location.postal_code, location.city_name];
  return [street, town]
    .map((part) =>
      part
        .map((value) => value?.trim())
        .filter(Boolean)
        .join(" ")
    )
    .filter(Boolean)
    .join(", ");
}
