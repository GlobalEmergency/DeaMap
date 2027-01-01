import { Globe, Heart, MapPin, ArrowRight, Building2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { HowToUse } from "@/components/locations/HowToUse";
import { PlaceCard } from "@/components/locations/PlaceCard";
import { PublishedSummary } from "@/components/locations/PublishedSummary";
import { communityPath, countryPath } from "@/lib/geography";
import { safeJsonLd } from "@/lib/json-ld";
import { countryMeta } from "@/lib/location-seo";
import {
  citiesOf,
  cityPlacePath,
  counted,
  countryTotals,
  formatNumber,
  latest,
  placeData,
  regionsOf,
  resolveCountryPage,
  withPage,
  type RegionPlaces,
} from "@/lib/places";
import { getPlaceIndex } from "@/lib/places-data";

interface Props {
  params: Promise<{ country: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}

const toStats = (region: RegionPlaces) => ({
  name: region.name,
  slug: region.slug,
  totalAeds: region.total,
  cityCount: region.cities.size,
});

async function getCountryStats(countryCode: string) {
  const country = (await getPlaceIndex()).get(countryCode);
  const all = country ? regionsOf(country) : [];
  const communities = all.filter((r) => r.primary).map(toStats);
  // Localities without a known region link straight to their city page. A country without any
  // region (city-states) lists only those.
  const localities = all
    .filter((r) => !r.primary)
    .flatMap(citiesOf)
    .map((city) => ({ name: city.name, count: city.count, path: cityPlacePath(city) }));
  const totals = country ? countryTotals(country) : { aeds: 0, cities: 0 };
  const updatedAt = all
    .flatMap(citiesOf)
    .reduce<string | null>((max, city) => latest(max, city.updatedAt), null);

  return {
    communities,
    localities,
    totalAeds: totals.aeds,
    totalCities: totals.cities,
    updatedAt,
    data: placeData(all.flatMap(citiesOf)),
  };
}

const countedRegions = (count: number, spain: boolean) =>
  spain
    ? counted(count, "comunidad autónoma", "comunidades autónomas")
    : counted(count, "región", "regiones");

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { country: slug } = await params;
  const resolved = resolveCountryPage(await getPlaceIndex(), slug);
  if (resolved.type !== "ok") return { title: "País no encontrado | DeaMap" };
  const { country } = resolved;

  const isSpain = country.code === "ES";
  const { totalAeds, totalCities, communities, data } = await getCountryStats(country.code);
  const { title, description } = countryMeta(
    country.name,
    data,
    totalAeds,
    communities.length,
    totalCities,
    isSpain
  );

  return {
    title,
    description,
    alternates: { canonical: countryPath(country) },
    openGraph: {
      title,
      description,
      url: countryPath(country),
      images: [{ url: "/og-image.png" }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og-image.png"] },
  };
}

export default async function CountryPage({ params, searchParams }: Props) {
  const { country: slug } = await params;
  const resolved = resolveCountryPage(await getPlaceIndex(), slug);
  if (resolved.type === "redirect") {
    permanentRedirect(withPage(resolved.to, (await searchParams).page));
  }
  if (resolved.type === "notfound") notFound();
  const { country } = resolved;

  const isSpain = country.code === "ES";
  const regionLabelSingular = isSpain ? "comunidad autónoma" : "región";

  const { communities, localities, totalAeds, totalCities, updatedAt, data } =
    await getCountryStats(country.code);

  const regionLabel =
    communities.length === 1 ? regionLabelSingular : isSpain ? "comunidades autónomas" : "regiones";
  const regions = countedRegions(communities.length, isSpain);
  const listed = communities.length
    ? communities.map((c) => ({ name: c.name, path: communityPath(slug, c.slug) }))
    : localities;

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
        item: `https://deamap.es/locations/${slug}`,
      },
    ],
  };

  const itemListLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `Desfibriladores en ${country.name} por ${communities.length ? regionLabelSingular : "ciudad"}`,
    numberOfItems: listed.length,
    itemListElement: listed.map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `https://deamap.es${item.path}`,
      name: `Desfibriladores en ${item.name}`,
    })),
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(breadcrumbLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(itemListLd) }}
      />

      {/* Hero */}
      <section className="bg-gradient-to-br from-blue-600 to-blue-800 text-white py-16">
        <div className="container mx-auto px-4 max-w-5xl">
          <div className="flex flex-wrap items-center gap-2 text-blue-200 text-sm mb-4">
            <Link href="/" className="hover:text-white transition-colors">
              DeaMap
            </Link>
            <span>/</span>
            <Link href="/locations" className="hover:text-white transition-colors">
              Desfibriladores
            </Link>
            <span>/</span>
            <span className="text-white">{country.name}</span>
          </div>

          <h1 className="text-4xl md:text-5xl font-bold mb-4 break-words">
            Desfibriladores en {country.name}
          </h1>
          <PublishedSummary
            sentence={`En ${country.name} hay ${counted(totalAeds, "desfibrilador publicado", "desfibriladores publicados")} en DeaMap, en ${counted(totalCities, "ciudad", "ciudades")}.`}
            updatedAt={updatedAt}
            total={totalAeds}
          />

          <div className="flex flex-wrap gap-4">
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Heart className="w-5 h-5 text-red-300" />
              <span className="font-semibold text-lg">{formatNumber(totalAeds)}</span>
              <span className="text-blue-200">
                {totalAeds === 1 ? "DEA registrado" : "DEAs registrados"}
              </span>
            </div>
            {communities.length > 0 && (
              <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
                <Building2 className="w-5 h-5 text-yellow-300" />
                <span className="font-semibold text-lg">{formatNumber(communities.length)}</span>
                <span className="text-blue-200">{regionLabel}</span>
              </div>
            )}
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <MapPin className="w-5 h-5 text-green-300" />
              <span className="font-semibold text-lg">{formatNumber(totalCities)}</span>
              <span className="text-blue-200">{totalCities === 1 ? "ciudad" : "ciudades"}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Community Grid */}
      <div className="container mx-auto px-4 max-w-5xl py-8">
        {communities.length > 0 && (
          <h2 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
            <Globe className="w-6 h-6 text-blue-600" />
            {isSpain ? "Comunidades Autónomas" : "Regiones"}
          </h2>
        )}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {communities.map((c) => (
            <Link
              key={c.slug}
              href={communityPath(slug, c.slug)}
              className="bg-white rounded-lg border border-gray-200 p-5 hover:shadow-md transition-all hover:border-blue-300 group"
            >
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-semibold text-gray-900 group-hover:text-blue-600 transition-colors">
                  {c.name}
                </h3>
                <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-blue-600 transition-colors" />
              </div>
              <div className="flex gap-4 text-sm text-gray-500">
                <span className="flex items-center gap-1">
                  <Heart className="w-3.5 h-3.5 text-red-400" />
                  {counted(c.totalAeds, "DEA", "DEAs")}
                </span>
                <span className="flex items-center gap-1">
                  <MapPin className="w-3.5 h-3.5 text-blue-400" />
                  {counted(c.cityCount, "ciudad", "ciudades")}
                </span>
              </div>
            </Link>
          ))}
        </div>

        {localities.length > 0 && (
          <section className="mt-10">
            <h2 className="text-xl font-bold text-gray-900 mb-4">
              {communities.length ? "Otras localidades" : "Ciudades"}
            </h2>
            {communities.length ? (
              <ul className="flex flex-wrap gap-2">
                {localities.map((c) => (
                  <li key={c.path}>
                    <Link href={c.path} prefetch={false} className="place-chip">
                      {c.name} <span>({formatNumber(c.count)})</span>
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {localities.map((c) => (
                  <PlaceCard
                    key={c.path}
                    href={c.path}
                    name={c.name}
                    detail={counted(c.count, "desfibrilador", "desfibriladores")}
                  />
                ))}
              </div>
            )}
          </section>
        )}

        <section className="mt-12 bg-white rounded-xl border border-gray-200 p-8">
          <div className="place-text">
            <h2>
              {data.located > 0 ? "Mapa de desfibriladores" : "Desfibriladores"} en {country.name}
            </h2>
            {communities.length === 1 && (
              <p>
                Hay datos de {regions}:{" "}
                <Link href={communityPath(slug, communities[0].slug)}>{communities[0].name}</Link> (
                {counted(communities[0].totalAeds, "DEA", "DEAs")}).
              </p>
            )}
            {communities.length > 1 && (
              <p>
                Hay datos de <strong>{regions}</strong>. Las que tienen más equipos son{" "}
                {communities.slice(0, 3).map((c, i, top) => (
                  <span key={c.slug}>
                    {i > 0 && (i === top.length - 1 ? " y " : ", ")}
                    <Link href={communityPath(slug, c.slug)}>{c.name}</Link> (
                    {counted(c.totalAeds, "DEA", "DEAs")})
                  </span>
                ))}
                .
              </p>
            )}
            <p>
              <Link href="/">Ver en el mapa</Link> el más cercano o{" "}
              <Link href="/dea/new-simple">añadir un DEA que falte</Link>.
            </p>
            <HowToUse countryCode={country.code} />
          </div>
        </section>
      </div>
    </div>
  );
}
