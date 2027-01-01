import { Heart, MapPin, Clock, ExternalLink, ChevronLeft, ChevronRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";
import { cache } from "react";

import { PUBLISHED_AED_WHERE } from "@/lib/aed-status";
import { prisma } from "@/lib/db";
import { communityPath, countryPath } from "@/lib/geography";
import { safeJsonLd } from "@/lib/json-ld";
import {
  counted,
  formatNumber,
  pageNumber,
  resolveCityPage,
  withPage,
  type CityPlace,
} from "@/lib/places";
import { getCityAedIds, getCityDistricts, getPlaceIndex } from "@/lib/places-data";

const ITEMS_PER_PAGE = 50;

interface Props {
  params: Promise<{ country: string; region: string; city: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}

const getCityStats = cache(async (city: CityPlace) => {
  const districtCounts = await getCityDistricts(city);
  const totalCount = districtCounts.reduce((sum, d) => sum + d.count, 0);
  return { totalCount, districtCounts };
});

async function getCityAeds(city: CityPlace, page: number) {
  const ids = await getCityAedIds(city, (page - 1) * ITEMS_PER_PAGE, ITEMS_PER_PAGE);
  return prisma.aed.findMany({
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
  });
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { country: countrySlug, region: regionSlug, city: citySlug } = await params;
  const { page: pageParam } = await searchParams;
  const resolved = resolveCityPage(await getPlaceIndex(), countrySlug, regionSlug, citySlug);
  if (resolved.type !== "ok") return { title: "Ciudad no encontrada | DeaMap" };
  const { region, city, path: canonical } = resolved;
  const cityName = city.name;
  const regionDisplayName = region.name;

  const currentPage = pageNumber(pageParam);
  const { totalCount } = await getCityStats(city);
  if (currentPage > Math.ceil(totalCount / ITEMS_PER_PAGE)) {
    return { title: "Página no encontrada | DeaMap" };
  }
  const pageSuffix = currentPage > 1 ? ` - Página ${currentPage}` : "";
  const title = `Desfibriladores en ${cityName} - ${counted(totalCount, "DEA disponible", "DEAs disponibles")}${pageSuffix}`;
  const description = `Encuentra ${counted(totalCount, "desfibrilador (DEA)", "desfibriladores (DEA)")} en ${cityName}, ${regionDisplayName}. Mapa interactivo, ubicaciones y horarios de acceso.`;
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
  const resolved = resolveCityPage(await getPlaceIndex(), countrySlug, regionSlug, citySlug);
  if (resolved.type === "notfound") notFound();
  if (resolved.type === "redirect") permanentRedirect(withPage(resolved.to, pageParam));
  const { country, region, city, path: cityUrl } = resolved;
  const cityName = city.name;
  const regionDisplayName = region.name;

  const currentPage = pageNumber(pageParam);
  const { totalCount, districtCounts } = await getCityStats(city);
  const totalPages = Math.ceil(totalCount / ITEMS_PER_PAGE);
  // Also a city left without AEDs since the index was read: it has no page to show.
  if (currentPage > totalPages) notFound();
  const aeds = await getCityAeds(city, currentPage);

  const byDistrict = new Map<string, typeof aeds>();
  for (const aed of aeds) {
    const district = aed.location?.district_name || "Otros";
    if (!byDistrict.has(district)) byDistrict.set(district, []);
    byDistrict.get(district)!.push(aed);
  }
  const sortedDistricts = [...byDistrict.entries()].sort((a, b) => b[1].length - a[1].length);

  const itemListLd =
    currentPage === 1
      ? {
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Desfibriladores en ${cityName}`,
          numberOfItems: totalCount,
          itemListElement: aeds.slice(0, 30).map((aed, i) => {
            const address = [
              aed.location?.street_type,
              aed.location?.street_name,
              aed.location?.street_number,
            ]
              .filter(Boolean)
              .join(" ");
            return {
              "@type": "ListItem",
              position: i + 1,
              item: {
                "@type": "MedicalDevice",
                name: aed.name,
                description: "Desfibrilador externo automático (DEA)",
                url: `https://deamap.es/dea/${aed.id}`,
                ...(address || aed.location?.city_name
                  ? {
                      location: {
                        "@type": "Place",
                        address: {
                          "@type": "PostalAddress",
                          ...(address ? { streetAddress: address } : {}),
                          ...(aed.location?.city_name
                            ? { addressLocality: aed.location.city_name }
                            : {}),
                          ...(aed.location?.postal_code
                            ? { postalCode: aed.location.postal_code }
                            : {}),
                          addressCountry: country.code,
                        },
                      },
                    }
                  : {}),
              },
            };
          }),
        }
      : null;

  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "DeaMap", item: "https://deamap.es" },
      {
        "@type": "ListItem",
        position: 2,
        name: "Desfibriladores",
        item: "https://deamap.es/locations",
      },
      {
        "@type": "ListItem",
        position: 3,
        name: country.name,
        item: `https://deamap.es${countryPath(country)}`,
      },
      {
        "@type": "ListItem",
        position: 4,
        name: regionDisplayName,
        item: `https://deamap.es${communityPath(countrySlug, regionSlug)}`,
      },
      { "@type": "ListItem", position: 5, name: cityName, item: `https://deamap.es${cityUrl}` },
    ],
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
            <Link
              href={communityPath(countrySlug, regionSlug)}
              className="hover:text-white transition-colors"
            >
              {regionDisplayName}
            </Link>
            <span>/</span>
            <span className="text-white">{cityName}</span>
          </div>

          <h1 className="text-4xl md:text-5xl font-bold mb-4 break-words">
            Desfibriladores en {cityName}
          </h1>
          <p className="text-xl text-blue-100 mb-6 max-w-2xl">
            {counted(
              totalCount,
              "desfibrilador (DEA) registrado",
              "desfibriladores (DEA) registrados"
            )}{" "}
            en {cityName}, {regionDisplayName}. Localiza el más cercano a ti.
          </p>

          <div className="flex flex-wrap gap-4">
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Heart className="w-5 h-5 text-red-300" />
              <span className="font-semibold text-lg">{formatNumber(totalCount)}</span>
              <span className="text-blue-200">
                {totalCount === 1 ? "DEA registrado" : "DEAs registrados"}
              </span>
            </div>
            {districtCounts.length > 1 && (
              <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
                <MapPin className="w-5 h-5 text-green-300" />
                <span className="font-semibold text-lg">{districtCounts.length}</span>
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
      {districtCounts.length > 3 && totalPages > 1 && (
        <section className="bg-white border-b">
          <div className="container mx-auto px-4 max-w-5xl py-6">
            <h2 className="text-lg font-semibold text-gray-900 mb-3">Distritos</h2>
            <div className="flex flex-wrap gap-2">
              {districtCounts.map(({ district_name, count }) => (
                <span
                  key={district_name || "otros"}
                  className="inline-flex items-center gap-1 bg-gray-100 text-gray-700 text-sm px-3 py-1 rounded-full"
                >
                  {district_name || "Otros"}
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

        {/* SEO Content */}
        {currentPage === 1 && (
          <section className="mt-12 bg-white rounded-xl border border-gray-200 p-8">
            <h2 className="text-2xl font-bold text-gray-900 mb-4">
              Desfibriladores (DEA) en {cityName}
            </h2>
            <div className="prose prose-gray max-w-none">
              <p>
                En {cityName} ({regionDisplayName}) hay actualmente{" "}
                <strong>
                  {counted(
                    totalCount,
                    "desfibrilador externo automático (DEA)",
                    "desfibriladores externos automáticos (DEA)"
                  )}
                </strong>{" "}
                registrados en DeaMap
                {districtCounts.length > 1 && (
                  <>
                    , distribuidos en{" "}
                    <strong>{formatNumber(districtCounts.length)} distritos</strong>
                  </>
                )}
                . Estos dispositivos son esenciales para atender paradas cardíacas, ya que pueden
                aumentar significativamente las posibilidades de supervivencia si se utilizan en los
                primeros minutos.
              </p>
              <p>
                <Link href="/" className="text-blue-600 hover:underline">
                  Usa nuestro mapa interactivo
                </Link>{" "}
                para encontrar desfibriladores cerca de ti, o{" "}
                <Link href="/dea/new-simple" className="text-blue-600 hover:underline">
                  colabora añadiendo un DEA
                </Link>{" "}
                que no esté registrado.
              </p>
              <h3>¿Qué hacer en caso de emergencia cardíaca?</h3>
              <ol>
                <li>
                  <strong>Llama al 112</strong> inmediatamente.
                </li>
                <li>
                  Inicia la <strong>reanimación cardiopulmonar (RCP)</strong>.
                </li>
                <li>
                  Pide a alguien que busque el <strong>desfibrilador más cercano</strong>.
                </li>
                <li>Sigue las instrucciones del DEA: el dispositivo te guía paso a paso.</li>
              </ol>
              <p>
                Aprende más sobre{" "}
                <Link
                  href="/guia/como-usar-desfibrilador"
                  className="text-blue-600 hover:underline"
                >
                  cómo usar un desfibrilador
                </Link>
                ,{" "}
                <Link href="/guia/que-es-un-dea" className="text-blue-600 hover:underline">
                  qué es un DEA
                </Link>{" "}
                o consulta la{" "}
                <Link href="/guia/normativa-dea-espana" className="text-blue-600 hover:underline">
                  normativa sobre desfibriladores en España
                </Link>
                .
              </p>
            </div>
          </section>
        )}

        {/* Back links */}
        <div className="mt-8 text-center flex flex-col gap-2">
          <Link
            href={communityPath(countrySlug, regionSlug)}
            className="inline-flex items-center justify-center gap-2 text-blue-600 hover:text-blue-700 font-medium"
          >
            <ExternalLink className="w-4 h-4" />
            Ver todas las ciudades de {regionDisplayName}
          </Link>
        </div>
      </div>
    </div>
  );
}
