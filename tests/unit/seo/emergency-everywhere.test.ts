import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { visibleText } from "../../../scripts/page-links.mjs";

import { originOf } from "@/lib/data-origins";
import { GUIDES, GUIDE_BY_SLUG } from "@/lib/guides";
import type { PlaceRow } from "@/lib/places";

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  aed: { findMany: vi.fn(), findUnique: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("next/cache", () => ({ unstable_cache: <T>(load: T) => load }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "aed-1" }),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
  notFound: () => {
    throw new Error("not found");
  },
  permanentRedirect: () => {
    throw new Error("redirect");
  },
}));

const ZONE = "llama al número de emergencias de tu zona";

function filesUnder(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path, pattern);
    return pattern.test(entry.name) ? [path] : [];
  });
}

/** "112" as a number of its own, and the words around it that say where it is valid. */
const NUMBER = /(?<![\d.])112(?!\d|\.\d)/g;
const WHERE = /España|Spain|Espagne|Espanha|Spanien|Unión Europea|Europ|\bUE\b|\bEU\b/;

describe("112 in general texts", () => {
  const files = [
    ...filesUnder("src", /\.(tsx?|json)$/).filter(
      (file) => file !== join("src", "lib", "emergency.ts")
    ),
    ...filesUnder(join("public", "colabora"), /\.(txt|vtt|html)$/),
    ...filesUnder(join("public", ".well-known"), /\.json$/),
    join("public", "llms.txt"),
    join("public", "llms-full.txt"),
    join("public", "app-store", "01-store-listings.json"),
  ];

  it("shouldAlwaysSayWhereTheNumberIsValid", () => {
    const bare = files.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return [...text.matchAll(NUMBER)]
        .filter((match) => !WHERE.test(text.slice(match.index - 90, match.index + 90)))
        .map((match) => `${file}: ${text.slice(match.index - 40, match.index + 10)}`);
    });

    expect(bare).toEqual([]);
  });

  it("shouldServeEveryGuideToAnyCountry", () => {
    for (const guide of GUIDES) {
      const text = [
        guide.title,
        guide.metaTitle,
        guide.description,
        ...guide.faq.flatMap(({ question, answer }) => [question, answer]),
        visibleText(renderToStaticMarkup(guide.content() as ReactElement)),
      ].join(" ");

      expect(text, guide.slug).not.toMatch(/llam\w* (siempre )?al 112/i);
    }
    const steps = renderToStaticMarkup(
      GUIDE_BY_SLUG.get("como-usar-desfibrilador")!.content() as ReactElement
    );
    expect(visibleText(steps)).toContain(
      "Paso 1: Llama a emergencias (112 en España y el resto de la UE, 911 en Uruguay)"
    );
  });
});

interface Walk {
  country: string;
  region: string | null;
  city: string;
  path: string;
  number: string | null;
  /** Data source of a record without a region. */
  host?: string;
  point: [number | null, number | null];
}

const WALKS: Walk[] = [
  {
    country: "ES",
    region: null,
    city: "Montevideo",
    path: "/locations/uruguay/montevideo/montevideo",
    number: "911",
    host: "catalogodatos.gub.uy",
    point: [-34.9, -56.2],
  },
  {
    country: "ES",
    region: "Aragón",
    city: "Jaca",
    path: "/locations/spain/aragon/jaca",
    number: "112",
    point: [42.57, -0.55],
  },
  {
    country: "JP",
    region: null,
    city: "Tokio",
    path: "/locations/japan/tokio/tokio",
    number: null,
    point: [35.6, 139.7],
  },
];

const record = (walk: Walk, changes: Record<string, unknown> = {}) => ({
  status: "PUBLISHED",
  publication_mode: "LOCATION_ONLY",
  country_code: walk.country,
  latitude: walk.point[0],
  longitude: walk.point[1],
  location: { admin_level_1: walk.region, city_name: walk.city },
  data_source: walk.host
    ? { name: "Fuente", config: { fileUrl: `https://${walk.host.toUpperCase()}/x.csv` } }
    : null,
  images: [],
  ...changes,
});

const cancelled = () =>
  Promise.reject(new Error("canceling statement due to user request (57014)"));

interface Failures {
  record?: boolean;
  source?: boolean;
  /** What the public API hands to the browser besides the id and the name. */
  client?: Record<string, unknown>;
}

const asksForTheSource = ([query]: unknown[]) =>
  Boolean((query as { select?: { data_source?: unknown } }).select?.data_source);

/** The record page as a visitor gets it: the server page and the client record inside it. */
async function openRecord(stored: ReturnType<typeof record>, failures: Failures = {}) {
  db.aed.findUnique.mockReset();
  db.aed.findUnique.mockImplementation((query: unknown) => {
    const source = asksForTheSource([query]);
    if (source ? failures.source : failures.record) return cancelled();
    // The record itself never carries the data source.
    const { data_source, ...own } = stored;
    return Promise.resolve(source ? { data_source } : own);
  });
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        success: true,
        data: {
          id: "aed-1",
          name: "DEA",
          latitude: 1,
          longitude: 1,
          location: {},
          images: [],
          ...failures.client,
        },
      }),
    })
  );
  const { default: DeaDetailPage } = await import("@/app/dea/[id]/page");
  render(await DeaDetailPage({ params: Promise.resolve({ id: "aed-1" }) }));
  await screen.findByText("Reportar un problema");
  return [...document.querySelectorAll('a[href^="tel:"]')].map((a) => a.getAttribute("href"));
}

describe("from the place to the guide and to the record", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it.each(WALKS)("shouldGiveTheRightNumberAllTheWayIn $city", async (walk) => {
    const row: PlaceRow = {
      country_code: walk.country,
      admin_level_1: walk.region,
      ine_code: null,
      city_name: walk.city,
      count: 3,
      updated_at: null,
      source_host: walk.host ?? null,
    };
    const totals = {
      district_name: null,
      postal_code: null,
      type: null,
      source_host: null,
      count: 3,
    };
    db.$queryRaw.mockImplementation((query: { sql: string }) =>
      Promise.resolve(
        query.sql.includes("MAX(GREATEST") ? [row] : query.sql.includes("LIMIT") ? [] : [totals]
      )
    );
    db.aed.findMany.mockResolvedValue([]);
    vi.resetModules();
    const { default: CityPage } = await import("@/app/locations/[country]/[region]/[city]/page");
    const [, , country, region, city] = walk.path.split("/");
    const html = renderToStaticMarkup(
      await CityPage({
        params: Promise.resolve({ country, region, city }),
        searchParams: Promise.resolve({}),
      })
    );

    expect(visibleText(html)).toContain(walk.number ? `lama al ${walk.number}` : ZONE.slice(1));
    expect(html).toContain('href="/guia/como-usar-desfibrilador"');

    const calls = await openRecord(record(walk));

    expect(calls).toEqual(walk.number ? [`tel:${walk.number}`] : []);
    if (walk.number) {
      expect(screen.getByRole("link", { name: `Llamar al ${walk.number}` })).toBeInTheDocument();
    } else {
      expect(screen.getByText(`En una emergencia, ${ZONE}.`)).toBeInTheDocument();
    }
    expect(document.body.textContent).not.toContain("catalogodatos");
  });

  it("shouldPreferAPointInUruguayToASpanishRegion", async () => {
    const calls = await openRecord(record({ ...WALKS[0], region: "Aragón" }));

    expect(calls).toEqual(["tel:911"]);
  });
});

describe("number of a record", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  const [uruguayan, spanish, japanese] = WALKS;
  const sourceQueries = () => db.aed.findUnique.mock.calls.filter(asksForTheSource).length;

  it.each([
    ["a point in the peninsula", [40.4, -3.7]],
    ["a point in the Canary Islands", [28.4, -16.3]],
  ] as const)("shouldShow112WithoutAskingTheSourceWithOnly %s", async (_, point) => {
    const walk: Walk = {
      ...spanish,
      region: null,
      point: [...point],
      host: "catalogodatos.gub.uy",
    };

    const calls = await openRecord(record(walk), { source: true });

    expect(calls).toEqual(["tel:112"]);
    expect(sourceQueries()).toBe(0);
    expect(db.aed.findUnique).toHaveBeenCalledTimes(1);
  });

  it("shouldNotAskTheSourceOfAForeignRecord", async () => {
    expect(await openRecord(record(japanese))).toEqual([]);
    expect(await openRecord(record({ ...japanese, country: "UY" }))).toEqual(["tel:911"]);
    expect(sourceQueries()).toBe(0);
  });

  it.each([
    ["no point", [null, null]],
    ["a null island point", [0, 0]],
  ] as const)("shouldKeep112WhenTheSourceQueryIsCancelledAndThereIs %s", async (_, point) => {
    const calls = await openRecord(record({ ...uruguayan, point: [...point] }), { source: true });

    expect(calls).toEqual(["tel:112"]);
    expect(sourceQueries()).toBe(1);
  });

  it("shouldGive911ToARecordWithoutAPointOnlyWhenItsSourceIsUruguayan", async () => {
    const lost: Walk = { ...uruguayan, point: [null, null] };

    expect(await openRecord(record(lost))).toEqual(["tel:911"]);
    for (const host of ["analisis.datosabiertos.jcyl.es", "tabular-api.data.gouv.fr", undefined]) {
      cleanup();
      expect(await openRecord(record({ ...lost, host }))).toEqual(["tel:112"]);
    }
  });

  it("shouldShow112ForASpanishPointEvenWhenTheRecordQueryIsCancelled", async () => {
    const calls = await openRecord(record(spanish), {
      record: true,
      client: { latitude: 40.4, longitude: -3.7 },
    });

    expect(calls).toEqual(["tel:112"]);
  });

  it("shouldGive911InTheBrowserForAPointInUruguay", async () => {
    const calls = await openRecord(record(uruguayan), {
      record: true,
      client: { country_code: "ES", latitude: -34.9, longitude: -56.2 },
    });

    expect(calls).toEqual(["tel:911"]);
  });

  it("shouldTakeTheCountryOfTheRecordInTheBrowser", async () => {
    const client = { country_code: "MA", latitude: 35.849, longitude: -5.357 };

    expect(await openRecord(record(japanese), { record: true, client })).toEqual([]);
    expect(screen.getByText(`En una emergencia, ${ZONE}.`)).toBeInTheDocument();
  });

  it("shouldDecideAnUnpublishedRecordOnlyFromWhatTheViewerIsAllowedToRead", async () => {
    const draft = record(spanish, { status: "DRAFT" });

    expect(await openRecord(draft, { client: { country_code: "MA" } })).toEqual([]);
    cleanup();
    expect(await openRecord(draft, { client: { country_code: "ES" } })).toEqual(["tel:112"]);
  });

  it("shouldRecogniseASourceHostWhateverItsCase", () => {
    expect(originOf("CatalogoDatos.GUB.uy")?.country).toBe("UY");
  });
});
