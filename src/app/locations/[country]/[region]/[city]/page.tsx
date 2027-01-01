import { Heart, MapPin, Clock, ExternalLink, ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { HowToUse } from "@/components/locations/HowToUse";
import { PlaceCard } from "@/components/locations/PlaceCard";
import { PublishedSummary } from "@/components/locations/PublishedSummary";
import { PUBLISHED_AED_WHERE } from "@/lib/aed-status";
import {
  districtName,
  districtTallies,
  postalCodeTallies,
  totalOf,
  type CitySummary,
  type Tally,
} from "@/lib/city-summary";
import { prisma } from "@/lib/db";
import { readWithRetry } from "@/lib/db-retry";
import { communityPath, countryPath } from "@/lib/geography";
import { safeJsonLd } from "@/lib/json-ld";
import { cityLabel, cityMeta } from "@/lib/location-seo";
import { nearbyCities } from "@/lib/nearby";
import {
  cityPlacePath,
  counted,
  formatNumber,
  pageNumber,
  resolveCityPage,
  withPage,
  type CityPlace,
} from "@/lib/places";
import { getCityAedIds, getCitySummary, getPlaceIndex } from "@/lib/places-data";

const ITEMS_PER_PAGE = 50;

interface Props {
  params: Promise<{ country: string; region: string; city: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}

const listed = (tallies: Tally[]) =>
  tallies.map(({ name, count }) => `${name} (${formatNumber(count)})`).join(", ");

function verificationText(verified: number, total: number) {
  const who =
    total === 1
      ? "Tiene"
      : `${formatNumber(verified)} de ellos ${verified === 1 ? "tiene" : "tienen"}`;
  return `${who} una verificación registrada en DeaMap, que no garantiza que hoy esté disponible.`;
}

/** Nothing when the records do not say where they came from. */
function originText({ origins, imported }: CitySummary) {
  const known = totalOf(origins);
  if (!known) return imported ? "Origen de los datos: importaciones de datos." : null;
  const parts = origins
    .map(({ name, count }) => {
      const from = name.startsWith("el ") ? `del ${name.slice(3)}` : `de ${name}`;
      return `${formatNumber(count)} ${count === 1 ? "procede" : "proceden"} ${from}`;
    })
    .join("; ");
  const other = imported - known;
  const rest =
    other > 0
      ? ` ${counted(other, "más procede", "más proceden")} de otras importaciones de datos.`
      : "";
  return `Origen de los datos: ${parts}.${rest}`;
}

/** Says so when not every AED has the value a list is made of. */
const among = (known: number, total: number, what: string) =>
  known < total ? ` (entre los ${formatNumber(known)} con ${what} indicado)` : "";

async function getCityAeds(city: CityPlace, page: number) {
  const ids = await getCityAedIds(city, (page - 1) * ITEMS_PER_PAGE, ITEMS_PER_PAGE);
  return readWithRetry(() =>
    prisma.aed.findMany({
      where: { ...PUBLISHED_AED_WHERE, id: { in: ids } },
      select: {
        id: true,
        name: true,
        location: {
          select: {
            street_type: true,
            street_name: true,
            street_number: true,
            city_name: true,
            district_name: true,
            postal_code: true,
          },
        },
        schedule: {
          select: {
            has_24h_surveillance: true,
            weekday_opening: true,
            weekday_closing: true,
            saturday_opening: true,
            saturday_closing: true,
            sunday_opening: true,
            sunday_closing: true,
          },
        },
      },
      orderBy: [{ location: { district_name: "asc" } }, { name: "asc" }, { id: "asc" }],
    })
  );
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { country: countrySlug, region: regionSlug, city: citySlug } = await params;
  const { page: pageParam } = await searchParams;
  const index = await getPlaceIndex();
  const resolved = resolveCityPage(index, countrySlug, regionSlug, citySlug);
  if (resolved.type !== "ok") return { title: "Ciudad no encontrada | DeaMap" };
  const { city, path: canonical } = resolved;

  const currentPage = pageNumber(pageParam);
  const { total } = await getCitySummary(city);
  const totalPages = Math.ceil(total / ITEMS_PER_PAGE);
  if (currentPage > totalPages) return { title: "Página no encontrada | DeaMap" };
  const { title, description } = cityMeta(
    cityLabel(index, city),
    city,
    total,
    currentPage,
    totalPages
  );
  const canonicalUrl = currentPage > 1 ? `${canonical}?page=${currentPage}` : canonical;

  return {
    title,
    description,
    alternates: { canonical: canonicalUrl },
    openGraph: {
      title,
      description,
      type: "article",
      url: canonicalUrl,
      images: [{ url: "/og-image.png", alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og-image.png"] },
  };
}

export default async function CityDeaPage({ params, searchParams }: Props) {
  const { country: countrySlug, region: regionSlug, city: citySlug } = await params;
  const { page: pageParam } = await searchParams;
  const index = await getPlaceIndex();
  const resolved = resolveCityPage(index, countrySlug, regionSlug, citySlug);
  if (resolved.type === "notfound") notFound();
  if (resolved.type === "redirect") permanentRedirect(withPage(resolved.to, pageParam));
  const { country, region, city, path: cityUrl } = resolved;
  const cityName = city.name;
  const label = cityLabel(index, city);
  // A locality without a known region has no region level to show.
  const regionUrl = region.primary ? communityPath(countrySlug, regionSlug) : null;

  const currentPage = pageNumber(pageParam);
  const summary = await getCitySummary(city);
  const totalCount = summary.total;
  const totalPages = Math.ceil(totalCount / ITEMS_PER_PAGE);
  // Also a city left without AEDs since the index was read: it has no page to show.
  if (currentPage > totalPages) notFound();
  const aeds = await getCityAeds(city, currentPage);
  const nearby = currentPage === 1 ? nearbyCities(index, city) : [];
  const districts = districtTallies(summary.districts, city);
  const districted = totalOf(districts);
  const postalCodes = postalCodeTallies(summary.postalCodes, city.countryCode);
  const districtOverview = districts.length > 3 && totalPages > 1;
  const origin = originText(summary);

  const byDistrict = new Map<string | null, typeof aeds>();
  for (const aed of aeds) {
    const district = districtName(aed.location?.district_name, city);
    if (!byDistrict.has(district)) byDistrict.set(district, []);
    byDistrict.get(district)!.push(aed);
  }
  const unnamed = districts.length ? "Sin distrito indicado" : "Listado";
  const sortedDistricts = [...byDistrict.entries()]
    .sort((a, b) => b[1].length - a[1].length)
    .map(([district, list]) => [district ?? unnamed, list] as const);

  const shown = sortedDistricts.flatMap(([, districtAeds]) => districtAeds);
  const itemListLd =
    currentPage === 1 && shown.length
      ? {
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Desfibriladores en ${label}`,
          numberOfItems: shown.length,
          itemListElement: shown.map((aed, i) => ({
            "@type": "ListItem",
            position: i + 1,
            name: aed.name,
            url: `https://deamap.es/dea/${aed.id}`,
          })),
        }
      : null;

  const crumbs = [
    { name: "DeaMap", item: "https://deamap.es" },
    { name: "Desfibriladores", item: "https://deamap.es/locations" },
    { name: country.name, item: `https://deamap.es${countryPath(country)}` },
    ...(regionUrl ? [{ name: region.name, item: `https://deamap.es${regionUrl}` }] : []),
    { name: cityName, item: `https://deamap.es${cityUrl}` },
  ];
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((crumb, i) => ({
      "@type": "ListItem",
      position: i + 1,
      ...crumb,
    })),
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
      />
      {itemListLd && (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: safeJsonLd(itemListLd) }}
        />
      )}

      {/* Hero */}
      <section className="bg-gradient-to-br from-blue-600 to-blue-800 text-white py-16">
        <div className="container mx-auto px-4 max-w-5xl">
          <div className="flex items-center gap-2 text-blue-200 text-sm mb-4 flex-wrap">
            <Link href="/" className="hover:text-white transition-colors">
              DeaMap
            </Link>
            <span>/</span>
            <Link href="/locations" className="hover:text-white transition-colors">
              Desfibriladores
            </Link>
            <span>/</span>
            <Link href={countryPath(country)} className="hover:text-white transition-colors">
              {country.name}
            </Link>
            <span>/</span>
            {regionUrl && (
              <>
                <Link href={regionUrl} className="hover:text-white transition-colors">
                  {region.name}
                </Link>
                <span>/</span>
              </>
            )}
            <span className="text-white">{cityName}</span>
          </div>

          <h1 className="text-4xl md:text-5xl font-bold mb-4 break-words">
            Desfibriladores en {label}
          </h1>
          <PublishedSummary
            sentence={`En ${label} hay ${counted(totalCount, "desfibrilador publicado", "desfibriladores publicados")} en DeaMap.`}
            updatedAt={city.updatedAt}
            total={totalCount}
          />

          <div className="flex flex-wrap gap-4">
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Heart className="w-5 h-5 text-red-300" />
              <span className="font-semibold text-lg">{formatNumber(totalCount)}</span>
              <span className="text-blue-200">
                {totalCount === 1 ? "DEA registrado" : "DEAs registrados"}
              </span>
            </div>
            {districts.length > 1 && (
              <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
                <MapPin className="w-5 h-5 text-green-300" />
                <span className="font-semibold text-lg">{districts.length}</span>
                <span className="text-blue-200">distritos</span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="bg-white border-b shadow-sm">
        <div className="container mx-auto px-4 max-w-5xl py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-gray-600 text-sm">Busca el desfibrilador más cercano a tu ubicación</p>
          <Link
            href="/"
            className="inline-flex items-center gap-2 bg-blue-600 text-white px-4 py-2 rounded-lg hover:bg-blue-700 transition-colors text-sm font-medium"
          >
            <MapPin className="w-4 h-4" />
            Ver en el mapa
          </Link>
        </div>
      </section>

      {/* District Overview */}
      {districtOverview && (
        <section className="bg-white border-b">
          <div className="container mx-auto px-4 max-w-5xl py-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-3">
              Distritos{among(districted, totalCount, "distrito")}
            </h2>
            <div className="flex flex-wrap gap-2">
              {districts.map(({ name, count }) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1 bg-gray-100 text-gray-700 text-sm px-3 py-1 rounded-full"
                >
                  {name}
                  <span className="text-gray-500 text-xs">({formatNumber(count)})</span>
                </span>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* AED Listings */}
      <div className="container mx-auto px-4 max-w-5xl py-8">
        {totalPages > 1 && (
          <p className="text-sm text-gray-500 mb-6">
            Mostrando {formatNumber((currentPage - 1) * ITEMS_PER_PAGE + 1)}-
            {formatNumber(Math.min(currentPage * ITEMS_PER_PAGE, totalCount))} de{" "}
            {counted(totalCount, "desfibrilador", "desfibriladores")}
          </p>
        )}

        {sortedDistricts.map(([district, districtAeds]) => (
          <section key={district} className="mb-8">
            <h2 className="text-2xl font-bold text-gray-900 mb-4 flex items-center gap-2">
              <MapPin className="w-5 h-5 text-blue-600" />
              {district}
              <span className="text-sm font-normal text-gray-500 ml-2">
                ({counted(districtAeds.length, "DEA", "DEAs")})
              </span>
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              {districtAeds.map((aed) => {
                const address = [
                  aed.location?.street_type,
                  aed.location?.street_name,
                  aed.location?.street_number,
                ]
                  .filter(Boolean)
                  .join(" ");
                const is24h = aed.schedule?.has_24h_surveillance;
                return (
                  <Link
                    key={aed.id}
                    href={`/dea/${aed.id}`}
                    className="bg-white rounded-lg border border-gray-200 p-4 hover:shadow-md transition-all hover:border-blue-300 group"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-gray-900 group-hover:text-blue-600 transition-colors truncate">
                          {aed.name}
                        </h3>
                        {address && (
                          <p className="text-sm text-gray-600 mt-1 flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                            {address}
                          </p>
                        )}
                        {aed.schedule && (
                          <p className="text-sm text-gray-500 mt-1 flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5 text-gray-400 flex-shrink-0" />
                            {is24h
                              ? "Disponible 24h"
                              : aed.schedule.weekday_opening && aed.schedule.weekday_closing
                                ? `L-V: ${aed.schedule.weekday_opening} - ${aed.schedule.weekday_closing}${aed.schedule.saturday_opening && aed.schedule.saturday_closing ? ` · Sáb: ${aed.schedule.saturday_opening} - ${aed.schedule.saturday_closing}` : ""}${aed.schedule.sunday_opening && aed.schedule.sunday_closing ? ` · Dom: ${aed.schedule.sunday_opening} - ${aed.schedule.sunday_closing}` : ""}`
                                : "Horario no especificado"}
                          </p>
                        )}
                      </div>
                      {is24h && (
                        <span className="flex-shrink-0 bg-green-100 text-green-800 text-xs font-medium px-2 py-1 rounded-full">
                          24h
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })}
            </div>
          </section>
        ))}

        {/* Pagination */}
        {totalPages > 1 && (
          <nav
            className="flex flex-wrap items-center justify-center gap-2 mt-8"
            aria-label="Paginación"
          >
            {currentPage > 1 && (
              <Link
                href={`${cityUrl}${currentPage === 2 ? "" : `?page=${currentPage - 1}`}`}
                className="inline-flex items-center gap-1 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
                Anterior
              </Link>
            )}
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
              .reduce<(number | "ellipsis")[]>((acc, p, i, arr) => {
                if (i > 0 && arr[i - 1] !== p - 1) acc.push("ellipsis");
                acc.push(p);
                return acc;
              }, [])
              .map((item, i) =>
                item === "ellipsis" ? (
                  <span key={`ellipsis-${i}`} className="px-2 text-gray-400">
                    ...
                  </span>
                ) : (
                  <Link
                    key={item}
                    href={`${cityUrl}${item === 1 ? "" : `?page=${item}`}`}
                    className={`px-3 py-2 text-sm font-medium rounded-lg transition-colors ${item === currentPage ? "bg-blue-600 text-white" : "text-gray-700 bg-white border border-gray-300 hover:bg-gray-50"}`}
                  >
                    {item}
                  </Link>
                )
              )}
            {currentPage < totalPages && (
              <Link
                href={`${cityUrl}?page=${currentPage + 1}`}
                className="inline-flex items-center gap-1 px-4 py-2 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
              >
                Siguiente
                <ChevronRight className="w-4 h-4" />
              </Link>
            )}
          </nav>
        )}

        {currentPage === 1 && (
          <section className="mt-12 bg-white rounded-xl border border-gray-200 p-8">
            <div className="place-text">
              <h2>Datos de {label} en DeaMap</h2>
              <ul>
                {!districtOverview && districts.length > 1 && (
                  <li>
                    Distritos con más equipos{among(districted, totalCount, "distrito")}:{" "}
                    {listed(districts.slice(0, 3))}.
                  </li>
                )}
                {postalCodes.length > 1 && (
                  <li>
                    Códigos postales con más equipos
                    {among(totalOf(postalCodes), totalCount, "código postal")}:{" "}
                    {listed(postalCodes.slice(0, 3))}.
                  </li>
                )}
                {summary.typed > 0 && (
                  <li>
                    {summary.typed === 1
                      ? `Tipo de sitio (solo 1 lo publica): ${summary.types[0].name}.`
                      : `Tipos de sitio, entre los ${formatNumber(summary.typed)} que lo publican: ${listed(summary.types)}.`}
                  </li>
                )}
                {city.verified > 0 && <li>{verificationText(city.verified, totalCount)}</li>}
                {origin && <li>{origin}</li>}
              </ul>
              <p>
                <Link href="/">Ver en el mapa</Link> el más cercano o{" "}
                <Link href="/dea/new-simple">añadir un DEA que falte</Link>.
              </p>
              <HowToUse countryCode={city.countryCode} />
            </div>
          </section>
        )}

        {nearby.length > 0 && (
          <section className="mt-10">
            <h2 className="text-xl font-bold text-gray-900 mb-4">Localidades cercanas a {label}</h2>
            <div className="grid gap-3 md:grid-cols-2">
              {nearby.map(({ city: other, km }) => (
                <PlaceCard
                  key={cityPlacePath(other)}
                  href={cityPlacePath(other)}
                  name={other.name}
                  detail={`${km < 1 ? "A menos de 1 km" : `A ${Math.round(km)} km`} · ${counted(other.count, "desfibrilador", "desfibriladores")}`}
                />
              ))}
            </div>
            <p className="text-sm text-gray-500 mt-2">Distancias aproximadas en línea recta.</p>
          </section>
        )}

        {/* Back links */}
        <div className="mt-8 text-center flex flex-col gap-2">
          <Link
            href={regionUrl ?? countryPath(country)}
            className="inline-flex items-center justify-center gap-2 text-blue-600 hover:text-blue-700 font-medium"
          >
            <ExternalLink className="w-4 h-4" />
            Ver todas las ciudades de {regionUrl ? region.name : country.name}
          </Link>
        </div>
      </div>
    </div>
  );
}
