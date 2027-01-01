/** Server side of the emergency number of one AED: its record first, its data source only if needed. */

import { originOf } from "./data-origins";
import { countryFromRecord, emergencyNumber, isPointIn, type RecordPlace } from "./emergency";

/** Where a data source comes from; nothing else about it is needed. */
export interface SourceRef {
  host?: string | null;
  name?: string | null;
}

/** Null only for a country whose number was not checked. */
export async function recordEmergencyNumber(
  place: RecordPlace,
  readSource: () => Promise<SourceRef | null>
): Promise<string | null> {
  let country = countryFromRecord(place);
  // Only the source can tell a Uruguayan record marked ES from a Spanish one without a point
  if (country === "ES" && !isPointIn("ES", place)) {
    const source = await readSource().catch(() => null);
    country = countryFromRecord(place, originOf(source?.host, source?.name)?.country);
  }
  return emergencyNumber(country);
}
