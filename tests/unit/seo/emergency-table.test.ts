/**
 * The emergency number of one AED record:
 *   1. country code other than ES ........................ that country's number, or none
 *   2. ES or no code, point in Uruguay ................... 911
 *   3. ES or no code, Uruguayan source, point not in Spain  911
 *   4. anything else, also with the source unread ........ 112
 * The browser applies the same rules without the source.
 */
import { describe, expect, it, vi } from "vitest";

import { countryFromRecord, emergencyNumber } from "@/lib/emergency";
import { recordEmergencyNumber } from "@/lib/record-emergency";

type Point = [number | null, number | null];

const NO_POINT: Point = [null, null];
const MADRID: Point = [40.42, -3.7];
const PARIS: Point = [48.86, 2.35];
const SWAPPED: Point = [2.17, 41.38];
const MONTEVIDEO: Point = [-34.9, -56.16];
const TANGIER: Point = [35.76, -5.83];

const uruguay = "catalogodatos.gub.uy";
const castile = "analisis.datosabiertos.jcyl.es";
const catalonia = "analisi.transparenciacatalunya.cat";
const unread = "unread";

type Row = [string, string | undefined, Point, string | undefined, string | null, string | null];

// case, country code, point, source, number from the server, number from the browser
const TABLE: Row[] = [
  ["Spain, point in Spain", "ES", MADRID, castile, "112", "112"],
  ["Spain, point outside its box", "ES", PARIS, catalonia, "112", "112"],
  ["Spain, latitude and longitude swapped", "ES", SWAPPED, catalonia, "112", "112"],
  ["Spain, null island", "ES", [0, 0], undefined, "112", "112"],
  ["Castile, no point", "ES", NO_POINT, castile, "112", "112"],
  ["Castile, no point, source unread", "ES", NO_POINT, unread, "112", "112"],
  ["Catalonia, no point, source unread", "ES", NO_POINT, unread, "112", "112"],
  ["no code, no point, no source", undefined, NO_POINT, undefined, "112", "112"],
  ["Uruguay marked ES, no point", "ES", NO_POINT, uruguay, "911", "112"],
  ["same, source unread (accepted limit)", "ES", NO_POINT, unread, "112", "112"],
  ["Uruguayan source, null island", "ES", [0, 0], uruguay, "911", "112"],
  ["Uruguayan source, point in Spain", "ES", MADRID, uruguay, "112", "112"],
  ["point in Uruguay, Spanish source", "ES", MONTEVIDEO, castile, "911", "911"],
  ["point in Uruguay, source unread", "ES", MONTEVIDEO, unread, "911", "911"],
  ["point in Uruguay, no code", "", MONTEVIDEO, undefined, "911", "911"],
  ["Uruguay", "UY", NO_POINT, undefined, "911", "911"],
  ["France", "FR", PARIS, undefined, "112", "112"],
  ["Austria", "AT", [48.21, 16.37], undefined, "112", "112"],
  ["Switzerland", "CH", [47.56, 7.59], undefined, "112", "112"],
  ["Belgium", "BE", [50.85, 4.35], undefined, "112", "112"],
  ["Germany", "de", [52.52, 13.4], undefined, "112", "112"],
  ["Morocco", "MA", TANGIER, undefined, null, null],
  ["Morocco, point in Spain's box", "MA", [35.85, -5.36], undefined, null, null],
];

describe("number of a record", () => {
  it.each(TABLE)("%s", async (_, countryCode, [latitude, longitude], host, server, browser) => {
    const place = { countryCode, latitude, longitude };
    const read = vi.fn(async () => {
      if (host === unread) throw new Error("canceling statement due to user request (57014)");
      return host ? { host } : null;
    });

    expect(await recordEmergencyNumber(place, read)).toBe(server);
    expect(emergencyNumber(countryFromRecord(place))).toBe(browser);
  });

  it.each([
    ["a point in Spain", "ES", MADRID],
    ["a point in Uruguay", "ES", MONTEVIDEO],
    ["another country", "FR", NO_POINT],
  ] as const)("shouldNotReadTheSourceWith %s", async (_, countryCode, [latitude, longitude]) => {
    const read = vi.fn(async () => ({ host: uruguay }));

    await recordEmergencyNumber({ countryCode, latitude, longitude }, read);

    expect(read).not.toHaveBeenCalled();
  });
});
