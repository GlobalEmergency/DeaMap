import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  jsonLdMismatches,
  pageLinks,
  titleCount,
  visibleText,
} from "../../../scripts/page-links.mjs";

import { buildPlaceIndex, citiesOf, cityPlacePath, regionsOf } from "@/lib/places";

import { PLACE_ROWS } from "../../fixtures/places";

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), aed: { findMany: vi.fn() } }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(load: T) => load }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Outside a server render React does not memoize; one shared index keeps this test fast.
  cache: <A extends unknown[], T>(load: (...args: A) => T) => {
    let shared: T | undefined;
    return (...args: A) => (args.length ? load(...args) : (shared ??= load(...args)));
  },
}));

import CountryPage from "@/app/locations/[country]/page";
import DirectoryPage, { generateMetadata as directoryMetadata } from "@/app/locations/page";
import { generateMetadata as countryMetadata } from "@/app/locations/[country]/page";
import RegionPage, {
  generateMetadata as regionMetadata,
} from "@/app/locations/[country]/[region]/page";
import CityPage, {
  generateMetadata as cityMetadata,
} from "@/app/locations/[country]/[region]/[city]/page";
import sitemap from "@/app/sitemap";

type Query = { sql: string; values: unknown[] };
type Key = { o: string; c: string; a: string | null; i: string | null; s: string | null };

/** Stands in for the database: the grouped places and the per-city summary rows. */
function runQuery(query: Query) {
  if (query.sql.includes("MAX(GREATEST")) return Promise.resolve(PLACE_ROWS);
  if (query.sql.includes("LIMIT")) return Promise.resolve([]);
  const keys = JSON.parse(
    query.values.find((value) => typeof value === "string" && value.startsWith("[{")) as string
  ) as Key[];
  const count = PLACE_ROWS.filter((r) =>
    keys.some(
      (k) =>
        k.o === r.country_code &&
        k.c === r.city_name &&
        k.a === r.admin_level_1 &&
        (k.a !== null || (k.i === r.ine_code && k.s === (r.source_id ?? null)))
    )
  ).reduce((sum, r) => sum + r.count, 0);
  return Promise.resolve(
    count ? [{ district_name: null, postal_code: null, type: null, source_host: null, count }] : []
  );
}

const paths = async () =>
  (await sitemap())
    .map(({ url }) => new URL(url).pathname)
    .filter((path) => path.startsWith("/locations/"))
    .map((path) => path.split("/").slice(2));

const searchParams = Promise.resolve({});

beforeEach(() => {
  db.$queryRaw.mockImplementation(runQuery);
  db.aed.findMany.mockResolvedValue([]);
});

describe("location pages listed in the sitemap", () => {
  it("shouldOpenEveryListedPageWithoutRedirecting", async () => {
    const listed = await paths();
    const failed: string[] = [];

    for (const [country, region, city] of listed) {
      try {
        if (city) {
          await CityPage({ params: Promise.resolve({ country, region, city }), searchParams });
        } else if (region) {
          await RegionPage({ params: Promise.resolve({ country, region }), searchParams });
        } else {
          await CountryPage({ params: Promise.resolve({ country }), searchParams });
        }
      } catch (error) {
        failed.push(`${[country, region, city].join("/")}: ${(error as Error).message}`);
      }
    }

    // Exactly the cities with three AEDs or more, no less and no other.
    const eligible = [...buildPlaceIndex(PLACE_ROWS).values()]
      .flatMap((country) => regionsOf(country).flatMap(citiesOf))
      .filter((city) => city.count >= 3)
      .map((city) => cityPlacePath(city).replace("/locations/", ""));
    const cityPaths = listed.filter((p) => p.length === 3).map((p) => p.join("/"));
    expect(cityPaths.sort()).toEqual(eligible.sort());
    expect(failed).toEqual([]);
  }, 60_000);

  it("shouldListTheValencianAndBalearicCommunities", async () => {
    const listed = (await paths()).map((p) => p.join("/"));

    expect(listed).toEqual(
      expect.arrayContaining(["spain/comunidad-valenciana", "spain/islas-baleares"])
    );
    expect(listed).not.toContain("spain/valladolid");
  });
});

const render = async (page: Promise<ReactElement>) => renderToStaticMarkup(await page);

const open = (path: string) => {
  const [country, region, city] = path.split("/").slice(2);
  if (city) return CityPage({ params: Promise.resolve({ country, region, city }), searchParams });
  if (region) return RegionPage({ params: Promise.resolve({ country, region }), searchParams });
  return CountryPage({ params: Promise.resolve({ country }), searchParams });
};

const announcedBy = async (path: string) => {
  const [country, region, city] = path.split("/").slice(2);
  const metadata = city
    ? await cityMetadata({ params: Promise.resolve({ country, region, city }), searchParams })
    : region
      ? await regionMetadata({ params: Promise.resolve({ country, region }), searchParams })
      : await countryMetadata({ params: Promise.resolve({ country }), searchParams });
  return titleCount(String(metadata.title));
};

describe("links of the directory, country and region pages", () => {
  it("shouldOpenDirectlyAndAnnounceTheSameCountAsTheirTarget", async () => {
    const failed: string[] = [];
    const countries = pageLinks(await render(DirectoryPage())).map((link) => link.path);
    const queue = [...new Set(countries)];
    const seen = new Map<string, number | null>();
    const cards: { from: string; path: string; count: number }[] = [];

    for (const from of queue) {
      let links: ReturnType<typeof pageLinks>;
      try {
        links = pageLinks(await render(open(from) as Promise<ReactElement>));
      } catch (error) {
        failed.push(`${from}: ${(error as Error).message}`);
        continue;
      }
      for (const { path, count } of links) {
        if (count !== null) cards.push({ from, path, count });
        if (seen.has(path)) continue;
        seen.set(path, null);
        const depth = path.split("/").length;
        if (depth === 3 || depth === 4) queue.push(path);
      }
    }

    for (const path of seen.keys()) {
      if (path.split("/").length < 3) continue;
      try {
        await open(path);
        seen.set(path, await announcedBy(path));
      } catch (error) {
        failed.push(`${path}: ${(error as Error).message}`);
      }
    }
    for (const { from, path, count } of cards) {
      const announced = seen.get(path);
      if (announced !== count) {
        failed.push(`${from} -> ${path}: card ${count}, page ${announced}`);
      }
    }

    expect(cards.filter((c) => c.path.split("/").length === 5).length).toBeGreaterThan(2600);
    expect(failed).toEqual([]);
  }, 180_000);
});

const cityRequest = (path: string, query: Record<string, string | string[]>) => {
  const [country, region, city] = path.split("/");
  return {
    params: Promise.resolve({ country, region, city }),
    searchParams: Promise.resolve(query),
  };
};

describe("city pagination", () => {
  const malaga = "spain/andalucia/malaga";

  it.each(["980", "99999999999999999999"])(
    "shouldReturnNotFoundForPageBeyondTheLastOne %s",
    async (page) => {
      await expect(CityPage(cityRequest(malaga, { page }))).rejects.toThrow("404");
    }
  );

  it.each(["abc", "-1", "0", "1", "2.5"])(
    "shouldShowTheFirstPageWithItsCleanCanonicalFor %s",
    async (page) => {
      await expect(CityPage(cityRequest(malaga, { page }))).resolves.toBeTruthy();
      const metadata = await cityMetadata(cityRequest(malaga, { page }));
      expect(metadata.alternates?.canonical).toBe(`/locations/${malaga}`);
    }
  );

  it("shouldKeepOnlyTheValidPageNumberWhenRedirecting", async () => {
    const query = Promise.resolve({ page: "2", utm_source: "x" });
    const to = "/locations/spain/castilla-y-leon/valladolid?page=2";
    const digest = expect.objectContaining({ digest: expect.stringContaining(`;${to};308`) });

    await expect(
      RegionPage({
        params: Promise.resolve({ country: "spain", region: "Valladolid" }),
        searchParams: query,
      })
    ).rejects.toEqual(digest);
    await expect(
      CountryPage({ params: Promise.resolve({ country: "valladolid" }), searchParams: query })
    ).rejects.toEqual(digest);
  });

  it("shouldReturnNotFoundWhenTheCityHasNoPublishedAedsLeft", async () => {
    db.$queryRaw.mockImplementation((query: Query) =>
      query.sql.includes("postal_code") ? Promise.resolve([]) : runQuery(query)
    );

    await expect(CityPage(cityRequest(malaga, {}))).rejects.toThrow("404");
  });
});

const textOf = (html: string) =>
  html
    .replace(/<script[^>]*>[^]*?<\/script>/g, " ")
    .replace(/<!--[^]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/ ([.,)])/g, "$1");

describe("figures shown for Spain", () => {
  const params = Promise.resolve({ country: "spain" });

  // The 8 Uruguayan records marked as Spanish (Montevideo and Paysandú) count in Uruguay.
  it("shouldCountOnlyRealCommunitiesEachLocalityOnceAndEveryAed", async () => {
    const html = await render(CountryPage({ params, searchParams }));
    const metadata = await countryMetadata({ params, searchParams });
    const text = textOf(html);

    expect(metadata.title).toBe("Desfibriladores en España: 29.206 DEA y mapa");
    expect(metadata.description).toContain(
      "Dónde hay un DEA en España: 29.206 desfibriladores publicados en DeaMap, en 11 comunidades autónomas y 2.377 ciudades"
    );
    expect(text).toContain("29.206 DEAs registrados");
    expect(text).toContain("11 comunidades autónomas");
    expect(text).toContain("2.377 ciudades");
    expect(text).toContain(
      "En España hay 29.206 desfibriladores publicados en DeaMap, en 2.377 ciudades."
    );
    expect(html).toContain('"numberOfItems":11,');

    const cards = pageLinks(html).filter((link) => link.count !== null);
    const unique = new Map(cards.map((card) => [card.path, card.count!]));
    expect([...unique.values()].reduce((sum, count) => sum + count, 0)).toBe(29206);
  });

  it("shouldShowTheSameFiguresInTheDirectory", async () => {
    const text = textOf(await render(DirectoryPage()));

    expect(text).toContain("España 29.206 DEAs 2.377 ciudades");
  });

  it("shouldNeverListTwoCitiesWithTheSameNameInACommunity", async () => {
    const regions = pageLinks(await render(CountryPage({ params, searchParams })))
      .map((link) => link.path)
      .filter((path) => path.split("/").length === 4);
    const repeated: string[] = [];

    for (const path of new Set(regions)) {
      const html = await render(open(path) as Promise<ReactElement>);
      const names = [...html.matchAll(/<h3[^>]*>([^<]*)<\/h3>/g)].map((m) => m[1]);
      repeated.push(...names.filter((name, i) => names.indexOf(name) !== i));
    }

    expect(repeated).toEqual([]);
  });

  it("shouldUseTheSingularForOne", async () => {
    vi.resetModules();
    db.$queryRaw.mockResolvedValue([
      {
        country_code: "ES",
        admin_level_1: "Aragón",
        ine_code: null,
        city_name: "Jaca",
        count: 1,
        updated_at: null,
      },
    ]);
    const { default: Country } = await import("@/app/locations/[country]/page");
    const { default: Region } = await import("@/app/locations/[country]/[region]/page");

    const country = textOf(await render(Country({ params, searchParams })));
    const region = textOf(
      await render(
        Region({ params: Promise.resolve({ country: "spain", region: "aragon" }), searchParams })
      )
    );

    expect(country).toContain("1 DEA registrado 1 comunidad autónoma 1 ciudad");
    for (const text of [country, region]) {
      expect(text).not.toMatch(/\b1 (DEAs|desfibriladores|ciudades|comunidades)/);
    }
  });
});

const render1 = async (path: string) =>
  render(path === "/locations" ? DirectoryPage() : (open(path) as Promise<ReactElement>));

const metadataOf = async (path: string) => {
  const [country, region, city] = path.split("/").slice(2);
  if (city)
    return cityMetadata({ params: Promise.resolve({ country, region, city }), searchParams });
  if (region) return regionMetadata({ params: Promise.resolve({ country, region }), searchParams });
  if (country) return countryMetadata({ params: Promise.resolve({ country }), searchParams });
  return directoryMetadata();
};

const listedLocations = async () =>
  (await sitemap())
    .map(({ url }) => new URL(url).pathname)
    .filter((path) => path.startsWith("/locations"));

describe("texts and structured data of every listed location page", () => {
  it("shouldHaveTheirOwnTitleAndDescription", async () => {
    const listed = await listedLocations();
    const titles = new Map<string, string>();
    const descriptions = new Map<string, string>();
    const repeated: string[] = [];

    for (const path of listed) {
      const metadata = await metadataOf(path);
      for (const [seen, value] of [
        [titles, String(metadata.title)],
        [descriptions, String(metadata.description)],
      ] as const) {
        if (seen.has(value)) repeated.push(`${seen.get(value)} = ${path}: ${value}`);
        seen.set(value, path);
      }
      expect(metadata.alternates?.canonical).toBe(path);
    }

    expect(repeated).toEqual([]);
  }, 120_000);

  it("shouldOnlyDescribeInJsonLdWhatThePageShows", async () => {
    const listed = await listedLocations();
    const sample = listed.filter((path, i) => path.split("/").length < 5 || i % 9 === 0);
    db.aed.findMany.mockResolvedValue([
      { id: "a1", name: "Equipo de prueba", location: null, schedule: null },
    ]);
    const wrong: string[] = [];

    for (const path of sample) {
      const html = await render1(path);
      wrong.push(...jsonLdMismatches(html).map((problem) => `${path}: ${problem}`));
      expect(html).not.toContain("MedicalDevice");
      expect(html).not.toContain("FAQPage");
    }

    expect(wrong).toEqual([]);
  }, 180_000);
});

describe("city page content", () => {
  const malaga = "/locations/spain/andalucia/malaga";

  it("shouldStateAQuotableSummaryAndWhatItDoesNotCover", async () => {
    const text = visibleText(await render1(malaga));

    expect(text).toContain("En Málaga hay 507 desfibriladores publicados en DeaMap.");
    expect(text).toContain("no todos los que puedan existir");
    expect(text).not.toContain("verificación registrada");
    expect(text).toContain("Cómo usar un DEA");
    expect(text).not.toMatch(/disminuyen un 10|Última actualización/);
  });
});

describe("sitemap dates and thin pages", () => {
  const place = (
    city: string,
    region: string | null,
    count: number,
    updated: string | null,
    country = "ES"
  ) => ({
    country_code: country,
    admin_level_1: region,
    ine_code: null,
    city_name: city,
    count,
    updated_at: updated,
  });

  it("shouldUseRealDatesAndLeaveOutCitiesWithFewerThanThreeAeds", async () => {
    vi.resetModules();
    db.$queryRaw.mockResolvedValue([
      place("Jaca", "Aragón", 5, "2026-03-01T10:00:00Z"),
      place("Huesca", "Aragón", 3, "2026-05-02T10:00:00Z"),
      place("Ansó", "Aragón", 2, "2026-09-03T10:00:00Z"),
      place("Viena", null, 815, null, "AT"),
    ]);
    const { default: map } = await import("@/app/sitemap");
    const dates = new Map(
      (await map()).map((entry) => [
        new URL(entry.url).pathname,
        entry.lastModified && new Date(entry.lastModified).toISOString().slice(0, 10),
      ])
    );

    expect(dates.get("/locations/spain/aragon/jaca")).toBe("2026-03-01");
    expect(dates.has("/locations/spain/aragon/anso")).toBe(false);
    expect(dates.get("/locations/spain/aragon")).toBe("2026-09-03");
    expect(dates.get("/locations/spain")).toBe("2026-09-03");
    expect(dates.get("/locations")).toBe("2026-09-03");
    expect(dates.has("/locations/austria/viena/viena")).toBe(true);
    expect(dates.get("/locations/austria/viena/viena")).toBeUndefined();
    expect(dates.get("/locations/austria")).toBeUndefined();
    expect(dates.get("/")).toBeUndefined();
    expect(dates.get("/app")).toBeUndefined();
    expect(dates.get("/guia/que-es-un-dea")).toBe("2027-01-01");
    expect(dates.get("/guia/cardioproteccion-espacios")).toBe("2027-01-01");
    expect(dates.get("/guia/como-usar-desfibrilador")).toBe("2027-01-01");
    expect(dates.get("/guia/normativa-dea-espana")).toBe("2026-04-13");
  });
});

describe("database failure", () => {
  it("shouldPropagateInsteadOfServingAnEmptyOrMissingPage", async () => {
    vi.resetModules();
    db.$queryRaw.mockRejectedValue(new Error("unavailable"));
    const pages = await Promise.all([
      import("@/app/sitemap"),
      import("@/app/locations/page"),
      import("@/app/locations/[country]/page"),
      import("@/app/locations/[country]/[region]/page"),
      import("@/app/locations/[country]/[region]/[city]/page"),
    ]);
    const [map, directory, country, region, city] = pages;
    const params = Promise.resolve({ country: "spain", region: "andalucia", city: "malaga" });

    await expect(map.default()).rejects.toThrow("unavailable");
    await expect(directory.default()).rejects.toThrow("unavailable");
    await expect(country.default({ params, searchParams })).rejects.toThrow("unavailable");
    await expect(region.default({ params, searchParams })).rejects.toThrow("unavailable");
    await expect(city.default({ params, searchParams })).rejects.toThrow("unavailable");
  });
});
