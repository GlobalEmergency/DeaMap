import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));

import robots from "@/app/robots";
import { summarizeCity } from "@/lib/city-summary";
import { originOf } from "@/lib/data-origins";
import { cityLabel, cityMeta, countryMeta, formatDate, regionMeta } from "@/lib/location-seo";
import { nearbyCities } from "@/lib/nearby";
import { buildPlaceIndex, citiesOf, regionsOf, type PlaceRow } from "@/lib/places";

import { PLACE_ROWS } from "../../fixtures/places";

/** Data with coordinates and streets, so that a map and addresses can be promised. */
const data = { streets: 1, located: 1 };
const es = { ...data, countryCode: "ES" };

const row = (
  city: string,
  region: string | null,
  lat: number | null = null,
  lng: number | null = null,
  extra: Partial<PlaceRow> = {}
): PlaceRow => ({
  country_code: "ES",
  admin_level_1: region,
  ine_code: "29",
  city_name: city,
  count: 1,
  updated_at: null,
  lat,
  lng,
  ...extra,
});

describe("titles and descriptions", () => {
  it("shouldUseTheSingularAndTheMainFigure", () => {
    expect(cityMeta("Atapuerca", es, 1, 1, 1)).toEqual({
      title: "Desfibriladores en Atapuerca: 1 DEA, mapa y dirección",
      description:
        "Dónde hay un DEA en Atapuerca: 1 desfibrilador publicado en DeaMap, con mapa y dirección. En una emergencia, llama al 112.",
    });
    expect(cityMeta("Málaga", es, 507, 1, 11).title).toBe(
      "Desfibriladores en Málaga: 507 DEA, mapa y direcciones"
    );
  });

  it("shouldTellLaterPagesApart", () => {
    const second = cityMeta("Málaga", es, 507, 2, 11);

    expect(second.title).toBe("Desfibriladores en Málaga: 507 DEA, página 2 de 11");
    expect(second.description).toContain("Página 2 de 11");
  });

  it("shouldDescribeRegionsAndCountries", () => {
    expect(regionMeta("Cataluña", data, 8228, 834).title).toBe(
      "Desfibriladores en Cataluña: 8.228 DEA en 834 ciudades"
    );
    expect(countryMeta("España", data, 29214, 11, 2379, true).title).toBe(
      "Desfibriladores en España: 29.214 DEA y mapa"
    );
    expect(countryMeta("Austria", data, 815, 0, 1, false).description).not.toContain("0 regiones");
    expect(regionMeta("Navarra", data, 0, 0).title).not.toContain("0 DEA");
  });

  it("shouldLeaveTheLargestNamesakeBareAndNameTheRegionOfTheOthers", () => {
    const index = buildPlaceIndex(PLACE_ROWS);
    const label = (country: string, region: string, slug: string) =>
      cityLabel(index, index.get(country)!.regions.get(region)!.cities.get(slug)!);

    expect(label("ES", "comunidad-de-madrid", "madrid")).toBe("Madrid");
    expect(label("ES", "castilla-la-mancha", "madrid")).toBe("Madrid (Castilla-La Mancha)");
    expect(label("UY", "montevideo", "montevideo")).toBe("Montevideo");
    expect(label("UY", "canelones", "montevideo")).toBe("Montevideo (Canelones)");
    expect(label("ES", "comunidad-de-madrid", "el-molar")).toBe("El Molar");
    expect(label("ES", "cataluna", "molar-el")).toBe("El Molar (Cataluña)");
  });

  it("shouldBreakATieByAddressWhateverTheOrderOfTheRows", () => {
    const rows = [row("El Molar", "Comunidad de Madrid"), row("Molar, El", "Cataluña")];

    for (const ordered of [rows, [...rows].reverse()]) {
      const index = buildPlaceIndex(ordered);
      const regions = index.get("ES")!.regions;
      expect(cityLabel(index, regions.get("cataluna")!.cities.get("molar-el")!)).toBe("El Molar");
      expect(cityLabel(index, regions.get("comunidad-de-madrid")!.cities.get("el-molar")!)).toBe(
        "El Molar (Comunidad de Madrid)"
      );
    }
  });

  it("shouldGiveEveryCityPageItsOwnTitleAndDescription", () => {
    const index = buildPlaceIndex(PLACE_ROWS);
    const titles: string[] = [];
    const descriptions: string[] = [];

    for (const city of [...index.values()].flatMap((c) => regionsOf(c).flatMap(citiesOf))) {
      const pages = Math.ceil(city.count / 50);
      for (let page = 1; page <= pages; page++) {
        const meta = cityMeta(cityLabel(index, city), city, city.count, page, pages);
        titles.push(meta.title);
        descriptions.push(meta.description);
      }
    }

    expect(titles.length).toBeGreaterThan(2600);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it("shouldWriteTheDateInSpanish", () => {
    expect(formatDate("2026-03-21T23:30:00Z")).toBe("22 de marzo de 2026");
    expect(formatDate(null)).toBeNull();
  });
});

describe("nearby localities", () => {
  const index = buildPlaceIndex([
    row("Centro", "Andalucía", 36.72, -4.42),
    row("Cerca", "Andalucía", 36.74, -4.42),
    row("Media", "Andalucía", 36.8, -4.42),
    row("Lejos", "Andalucía", 37.5, -4.42),
    row("Sin Punto", "Andalucía"),
    row("Punto Cero", "Andalucía", 0, 0),
    ...Array.from({ length: 10 }, (_, i) => row(`Vecina ${i}`, "Andalucía", 36.7, -4.45)),
    // Says it is in Burgos (province 09) but its coordinates are next to Málaga.
    ...["A", "B", "C", "D", "E"].map((name) =>
      row(`Burgos ${name}`, "Castilla y León", 42.3, -3.7, { ine_code: "09" })
    ),
    row("Mal Situada", "Castilla y León", 36.72, -4.43, { ine_code: "09" }),
  ]);
  const city = (region: string, slug: string) =>
    index.get("ES")!.regions.get(region)!.cities.get(slug)!;

  it("shouldReturnAtMostEightByDistanceWithinTheRadius", () => {
    const near = nearbyCities(index, city("andalucia", "centro"));

    expect(near).toHaveLength(8);
    expect(near[0]).toMatchObject({ city: { slug: "cerca" } });
    expect(near.map((n) => n.km)).toEqual([...near.map((n) => n.km)].sort((a, b) => a - b));
    expect(near.map((n) => n.city.slug)).not.toEqual(
      expect.arrayContaining(["centro", "lejos", "sin-punto", "punto-cero", "mal-situada"])
    );
    for (const slug of ["lejos", "mal-situada", "punto-cero"]) {
      expect(near.map((n) => n.city.slug)).not.toContain(slug);
    }
  });

  it("shouldReturnNothingForACityWithoutReliableCoordinates", () => {
    expect(nearbyCities(index, city("andalucia", "punto-cero"))).toEqual([]);
    expect(nearbyCities(index, city("castilla-y-leon", "mal-situada"))).toEqual([]);
  });
});

describe("what a city page may tell", () => {
  it("shouldSummarizeDistrictsPostalCodesPublicTypesAndKnownOrigins", () => {
    const base = { district_name: null, postal_code: null, type: null, source_host: null };
    const summary = summarizeCity([
      {
        ...base,
        district_name: "Centro",
        postal_code: "29001",
        type: " Farmacia ",
        source_host: "datos.comunidad.madrid",
        count: 3,
      },
      { ...base, district_name: "Este", postal_code: "29002", type: "farmacia", count: 2 },
      { ...base, source_host: "example.org", count: 4 },
    ]);

    expect(summary).toEqual({
      total: 9,
      districts: [
        { name: "Centro", count: 3 },
        { name: "Este", count: 2 },
      ],
      postalCodes: [
        { name: "29001", count: 3 },
        { name: "29002", count: 2 },
      ],
      types: [{ name: "Farmacia", count: 5 }],
      typed: 5,
      imported: 0,
      origins: [{ name: "datos abiertos de la Comunidad de Madrid", count: 3 }],
    });
  });

  it("shouldNeverNameAnUnknownSource", () => {
    expect(originOf("https://intranet.example.org/lista.csv")).toBeNull();
    expect(originOf("no es una direccion")).toBeNull();
    expect(originOf(null)).toBeNull();
  });
});

describe("robots rules", () => {
  it("shouldRepeatThePrivateExclusionsForEveryNamedAssistant", () => {
    const rules = [robots().rules].flat();
    const everyone = rules.find((r) => r.userAgent === "*")!;
    const named = rules.find((r) => Array.isArray(r.userAgent))!;

    expect(named.userAgent).toEqual([
      "GPTBot",
      "OAI-SearchBot",
      "ChatGPT-User",
      "ClaudeBot",
      "Claude-SearchBot",
      "Claude-User",
      "PerplexityBot",
      "Perplexity-User",
      "Google-Extended",
      "Applebot-Extended",
      "CCBot",
    ]);
    expect(named.allow).toEqual(everyone.allow);
    expect(named.disallow).toEqual(everyone.disallow);
    expect(named.disallow).toEqual(
      ["/admin", "/api", "/import", "/org"].flatMap((area) => [`${area}$`, `${area}?`, `${area}/`])
    );
  });
});
