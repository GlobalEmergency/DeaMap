import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { visibleText } from "../../../scripts/page-links.mjs";

import type { PlaceRow } from "@/lib/places";

import { PLACE_ROWS } from "../../fixtures/places";

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), aed: { findMany: vi.fn() } }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(load: T) => load }));

interface SummaryRow {
  district_name: string | null;
  postal_code: string | null;
  type: string | null;
  source_host: string | null;
  source_name: string | null;
  imported: boolean;
  count: number;
}

const summaryRow = (count: number, extra: Partial<SummaryRow> = {}): SummaryRow => ({
  district_name: null,
  postal_code: null,
  type: null,
  source_host: null,
  source_name: null,
  imported: false,
  count,
  ...extra,
});

const place = (
  city: string,
  region: string | null,
  count: number,
  extra: Partial<PlaceRow> = {}
): PlaceRow => ({
  country_code: "ES",
  admin_level_1: region,
  ine_code: null,
  city_name: city,
  count,
  updated_at: null,
  streets: count,
  located: count,
  ...extra,
});

const URUGUAY = "catalogodatos.gub.uy";

/** Loads the pages again so that the index is built from these rows. */
async function site(rows: PlaceRow[], summary: SummaryRow[] = [], aeds: unknown[] = []) {
  vi.resetModules();
  db.$queryRaw.mockImplementation((query: { sql: string }) =>
    Promise.resolve(
      query.sql.includes("MAX(GREATEST") ? rows : query.sql.includes("LIMIT") ? [] : summary
    )
  );
  db.aed.findMany.mockResolvedValue(aeds);
  const [directory, country, region, city] = await Promise.all([
    import("@/app/locations/page"),
    import("@/app/locations/[country]/page"),
    import("@/app/locations/[country]/[region]/page"),
    import("@/app/locations/[country]/[region]/[city]/page"),
  ]);
  const searchParams = Promise.resolve({});
  const props = (path: string) => {
    const [countrySeg, regionSeg, citySeg] = path.split("/").slice(2);
    return {
      params: Promise.resolve({ country: countrySeg, region: regionSeg, city: citySeg }),
      searchParams,
    };
  };
  const moduleOf = (path: string) => [directory, country, region, city][path.split("/").length - 2];

  return {
    async page(path: string) {
      const render = moduleOf(path).default as (p: unknown) => Promise<ReactElement>;
      return visibleText(renderToStaticMarkup(await render(props(path))));
    },
    async meta(path: string) {
      const generate = moduleOf(path).generateMetadata as (
        p: unknown
      ) => Promise<{ title?: unknown; description?: unknown }>;
      const { title, description } = await generate(props(path));
      return `${String(title)} | ${String(description)}`;
    },
  };
}

beforeEach(() => {
  db.$queryRaw.mockReset();
});

describe("emergency number of each place", () => {
  const VERIFIED: Record<string, string> = {
    ES: "112",
    AT: "112",
    FR: "112",
    CH: "112",
    BE: "112",
    DE: "112",
    UY: "911",
  };

  it("shouldUseTheNumberOfEveryCountryWithData", async () => {
    const pages = await site(PLACE_ROWS, [summaryRow(5000)]);
    const { buildPlaceIndex, citiesOf, cityPlacePath, regionsOf } = await import("@/lib/places");
    const { countryFromCode } = await import("@/lib/geography");
    const index = buildPlaceIndex(PLACE_ROWS);
    const wrong: string[] = [];

    expect([...index.keys()].sort()).toEqual(Object.keys(VERIFIED).sort());
    for (const country of index.values()) {
      const region = regionsOf(country)[0];
      const city = citiesOf(region)[0];
      const countryPath = `/locations/${countryFromCode(country.code).slug}`;
      const own = VERIFIED[country.code];
      const other = own === "112" ? "911" : "112";
      const texts = [
        await pages.page(countryPath),
        await pages.page(cityPlacePath(city)),
        await pages.meta(cityPlacePath(city)),
        ...(region.primary ? [await pages.page(`${countryPath}/${region.slug}`)] : []),
      ];
      for (const text of texts) {
        if (!new RegExp(`[Ll]lama al ${own}\\b`).test(text)) wrong.push(`${countryPath}: ${own}`);
        if (new RegExp(`[Ll]lama al ${other}\\b`).test(text))
          wrong.push(`${countryPath}: ${other}`);
      }
    }

    expect(wrong).toEqual([]);
  }, 60_000);

  it("shouldNotGuessANumberForAnUncheckedCountry", async () => {
    const pages = await site([place("Tokio", null, 3, { country_code: "JP" })], [summaryRow(3)]);

    for (const text of [
      await pages.page("/locations/japan/tokio/tokio"),
      await pages.meta("/locations/japan/tokio/tokio"),
      await pages.page("/locations"),
    ]) {
      expect(text).toMatch(/[Ll]lama al número de emergencias de tu zona/);
      expect(text).not.toMatch(/[Ll]lama al \d/);
    }
  });
});

describe("claims backed by the data of the place", () => {
  const jaca = "/locations/spain/aragon/jaca";

  it("shouldNotPromiseAddressesNorAMapWithoutThem", async () => {
    const pages = await site(
      [place("Jaca", "Aragón", 4, { streets: 0, located: 0 })],
      [summaryRow(4)]
    );
    const metas = await Promise.all(
      [jaca, "/locations/spain/aragon", "/locations/spain", "/locations"].map((path) =>
        pages.meta(path)
      )
    );

    for (const meta of metas) {
      expect(meta).not.toMatch(/direcci[oó]n/i);
      expect(meta).not.toMatch(/\by mapa\b|, mapa\b|con mapa|el mapa y/);
    }
    expect(await pages.page(jaca)).not.toMatch(/Origen de los datos|importaciones/);
  });

  it("shouldNameTheOriginOnlyAsFarAsTheRecordsSay", async () => {
    const host = "analisis.datosabiertos.jcyl.es";
    const pages = await site(
      [place("Jaca", "Aragón", 10)],
      [
        summaryRow(6, { source_host: host, imported: true }),
        summaryRow(1, { source_name: "SAMUR - Registro Municipal", imported: true }),
        summaryRow(3),
      ]
    );
    const text = await pages.page(jaca);

    expect(text).toContain("6 proceden de datos abiertos de la Junta de Castilla y León");
    expect(text).toContain("1 procede del registro municipal del SAMUR de Madrid");
    expect(text).not.toContain("otras importaciones");
  });

  it("shouldMentionVerificationOnlyWhenThereIsOne", async () => {
    const none = await site([place("Jaca", "Aragón", 4)], [summaryRow(4)]);
    expect(await none.page(jaca)).not.toMatch(/verificaci[oó]n/);
    expect(await none.page("/locations/spain/aragon")).not.toMatch(/verificaci[oó]n/);

    const some = await site([place("Jaca", "Aragón", 4, { verified: 2 })], [summaryRow(4)]);
    expect(await some.page(jaca)).toContain("2 de ellos tienen una verificación registrada");
    expect(await some.page("/locations/spain/aragon")).toContain(
      "2 equipos tienen una verificación registrada"
    );
  });

  it("shouldAgreeWhenASingleAedPublishesItsPlaceType", async () => {
    const pages = await site(
      [place("Jaca", "Aragón", 4)],
      [summaryRow(1, { type: "Farmacia" }), summaryRow(3)]
    );
    const text = await pages.page(jaca);

    expect(text).toContain("Tipo de sitio (solo 1 lo publica): Farmacia.");
    expect(text).not.toContain("entre los 1");
  });

  it("shouldShowOnlyDistrictsAndPostalCodesThatSaySomething", async () => {
    const pages = await site(
      [place("Madrid", "Comunidad de Madrid", 20)],
      [
        summaryRow(6, { district_name: "1", postal_code: "28001" }),
        summaryRow(5, { district_name: "08", postal_code: "28002" }),
        summaryRow(4, { district_name: "Madrid", postal_code: "00000" }),
        summaryRow(3, { district_name: "99" }),
        summaryRow(2),
      ]
    );
    const text = await pages.page("/locations/spain/comunidad-de-madrid/madrid");

    expect(text).toContain("Centro (6), Fuencarral-El Pardo (5)");
    expect(text).toContain("entre los 11 con distrito indicado");
    expect(text).toContain("entre los 11 con código postal indicado");
    expect(text).not.toMatch(/00000|\b99 \(|Madrid \(4\)/);
  });

  it("shouldNotUseTheCityNameOrABareNumberAsDistrict", async () => {
    const aed = (id: string, district: string | null) => ({
      id,
      name: `Equipo ${id}`,
      schedule: null,
      location: { district_name: district },
    });
    const pages = await site(
      [place("Barcelona", "Cataluña", 3)],
      [summaryRow(2, { district_name: "Barcelona" }), summaryRow(1, { district_name: "5" })],
      [aed("a", "Barcelona"), aed("b", "BARCELONA"), aed("c", "5")]
    );
    const text = await pages.page("/locations/spain/cataluna/barcelona");

    expect(text).not.toMatch(/distrito/i);
    expect(text).toContain("Listado (3 DEAs)");
  });
});

describe("headings and agreement", () => {
  it("shouldUseTheSameNameInTheHeadingAndTextsOfANamesake", async () => {
    const pages = await site(
      [place("El Molar", "Comunidad de Madrid", 5), place("Molar, El", "Cataluña", 1)],
      [summaryRow(1)]
    );
    const smaller = await pages.page("/locations/spain/cataluna/molar-el");

    expect(smaller).toContain("Desfibriladores en El Molar (Cataluña) ");
    expect(smaller).toContain("Datos de El Molar (Cataluña) en DeaMap");
    const larger = await pages.page("/locations/spain/comunidad-de-madrid/el-molar");
    expect(larger).not.toContain("El Molar (");
  });

  it("shouldTitleTheCityCardsOfARegionAndAgreeWithOne", async () => {
    const pages = await site([
      place("Viena", "Viena", 3, { country_code: "AT" }),
      place("Jaca", "Aragón", 2),
    ]);

    expect(await pages.page("/locations/spain/aragon")).toContain(
      "Ciudad de Aragón con desfibriladores"
    );
    const austria = await pages.page("/locations/austria");
    expect(austria).toContain("Hay datos de 1 región: Viena (3 DEAs)");
    expect(austria).not.toContain("Las que tienen más");
    expect(await pages.page("/locations")).toContain("Solo se cuentan los que tienen localidad");
  });
});

describe("data sources", () => {
  it("shouldNameEveryProductionSourceAndNothingElse", async () => {
    const { originOf } = await import("@/lib/data-origins");
    const { COMMUNITY_BY_SLUG } = await import("@/lib/geography");
    const hosts = [
      "datos.comunidad.madrid",
      "analisi.transparenciacatalunya.cat",
      "opendata.euskadi.eus",
      "analisis.datosabiertos.jcyl.es",
      "ficheiros-web.xunta.gal",
      "data.wien.gv.at",
      "datosabiertos.malaga.eu",
      "tabular-api.data.gouv.fr",
      "catalogodatos.gub.uy",
      "data.bs.ch",
      "dipcas.opendatasoft.com",
      "www.santacruzdetenerife.es",
      "opendata.brussels.be",
    ];
    const origins = [
      ...hosts.map((host) => originOf(host)),
      originOf(null, "SAMUR - Registro Municipal"),
    ];

    for (const origin of origins) {
      expect(origin?.label).toBeTruthy();
      if (origin?.community) expect(COMMUNITY_BY_SLUG.has(origin.community)).toBe(true);
    }
    expect(originOf("constructor")).toBeNull();
    expect(originOf("__proto__")).toBeNull();
    expect(originOf(null, "constructor")).toBeNull();
    expect(originOf(null, "Fichero de un particular")).toBeNull();
  });
});

describe("localities without a region, placed by their source", () => {
  const junta = { source_id: "j", source_host: "analisis.datosabiertos.jcyl.es" };
  const geodae = { source_id: "g", source_host: "tabular-api.data.gouv.fr" };

  it("shouldAssignTheCommunityOfTheSourceBeforeTheProvinceCode", async () => {
    const { buildPlaceIndex } = await import("@/lib/places");
    const regions = buildPlaceIndex([
      place("Juzbado", null, 8, junta),
      place("Asturias", null, 1, junta),
      place("Osorno", null, 2, { ...junta, ine_code: "28" }),
      place("Toro", "Andalucía", 2, junta),
      place("Morhange", null, 1, { ...geodae, ine_code: null }),
    ]).get("ES")!.regions;

    expect([...regions.get("castilla-y-leon")!.cities.keys()].sort()).toEqual([
      "asturias",
      "juzbado",
      "osorno",
    ]);
    expect(regions.get("andalucia")!.cities.has("toro")).toBe(true);
    expect(regions.get("morhange")).toMatchObject({ primary: false });
  });

  it("shouldCountTheUruguayanRecordsMarkedAsSpanishInUruguay", async () => {
    const {
      buildPlaceIndex,
      countryTotals,
      resolveCityPage,
      resolveRegionPage,
      resolveCountryPage,
    } = await import("@/lib/places");
    const msp = { source_id: "m", source_host: URUGUAY };
    const index = buildPlaceIndex([
      place("Montevideo", "Montevideo", 10, { country_code: "UY" }),
      place("Montevideo", null, 6, msp),
      place("Jaca", "Aragón", 1),
    ]);
    const to = { type: "redirect", to: "/locations/uruguay/montevideo/montevideo" };

    expect(countryTotals(index.get("ES")!).aeds).toBe(1);
    expect(countryTotals(index.get("UY")!).aeds).toBe(16);
    expect(resolveRegionPage(index, "spain", "montevideo")).toEqual(to);
    expect(resolveCityPage(index, "spain", "montevideo", "montevideo")).toEqual(to);
    expect(resolveCountryPage(index, "montevideo")).toEqual(to);
  });

  it("shouldReachEveryFormerAddressInOneStep", async () => {
    const places = await import("@/lib/places");
    const { toSlug } = await import("@/lib/provinces");
    const index = places.buildPlaceIndex(PLACE_ROWS);
    const opens = (path: string) => {
      const [, , country, region, city] = path.split("/");
      const found = city
        ? places.resolveCityPage(index, country, region, city)
        : places.resolveRegionPage(index, country, region);
      return found.type === "ok";
    };
    const failed: string[] = [];

    const slugs = new Set(
      PLACE_ROWS.filter((row) => row.country_code === "ES" && !row.admin_level_1).map((row) =>
        toSlug(row.city_name)
      )
    );
    for (const slug of slugs) {
      for (const [address, found] of [
        [`/${slug}`, places.resolveCountryPage(index, slug)],
        [`/spain/${slug}`, places.resolveRegionPage(index, "spain", slug)],
        [`/spain/${slug}/${slug}`, places.resolveCityPage(index, "spain", slug, slug)],
      ] as const) {
        if (found.type === "notfound") failed.push(`${address}: 404`);
        if (found.type === "redirect" && !opens(found.to)) failed.push(`${address}: ${found.to}`);
      }
    }

    expect(slugs.size).toBeGreaterThan(400);
    expect(failed).toEqual([]);
  }, 60_000);
});

/** Longest matching rule wins; `$` anchors the end (RFC 9309). */
function allows(rules: { allow: string[]; disallow: string[] }, path: string) {
  const best = (patterns: string[]) =>
    Math.max(
      -1,
      ...patterns
        .filter((p) => (p.endsWith("$") ? path === p.slice(0, -1) : path.startsWith(p)))
        .map((p) => p.length)
    );
  return best(rules.allow) >= best(rules.disallow);
}

describe("private areas", () => {
  it("shouldCloseTheirRootsWithoutClosingLookAlikes", async () => {
    const { default: robots } = await import("@/app/robots");
    const groups = [robots().rules].flat() as { allow: string[]; disallow: string[] }[];

    for (const group of groups) {
      for (const path of ["/admin", "/import", "/org", "/api", "/admin?x=1", "/org/x", "/api/x"]) {
        expect(allows(group, path), path).toBe(false);
      }
      for (const path of ["/administracion", "/organizaciones", "/importar", "/api/docs"]) {
        expect(allows(group, path), path).toBe(true);
      }
    }
  });

  it.each(["admin", "import", "verify"])("shouldAskNotToIndex /%s", async (area) => {
    const layout = (await import(`../../../src/app/${area}/layout.tsx`)) as {
      metadata: { robots: unknown };
      default: (props: { children: ReactNode }) => ReactNode;
    };

    expect(layout.metadata.robots).toEqual({ index: false, follow: false });
    expect(layout.default({ children: "x" })).toBe("x");
  });
});
