import { Globe, Heart, MapPin, ArrowRight, Building2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { communityPath } from "@/lib/geography";
import { safeJsonLd } from "@/lib/json-ld";
import {
  counted,
  countryTotals,
  formatNumber,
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
  const primary = all.filter((r) => r.primary);
  // A country without any region (city-states) lists its localities as before.
  const communities = (primary.length ? primary : all).map(toStats);
  const otherLocalities = (primary.length ? all.filter((r) => !r.primary) : []).map(toStats);
  const totals = country ? countryTotals(country) : { aeds: 0, cities: 0 };
  const totalAeds = totals.aeds;
  const totalCities = totals.cities;

  return { communities, otherLocalities, totalAeds, totalCities };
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
  const { totalAeds, totalCities, communities } = await getCountryStats(country.code);
  const regions = countedRegions(communities.length, isSpain);
  const cities = counted(totalCities, "ciudad", "ciudades");
  const title = `Desfibriladores en ${country.name} — ${counted(totalAeds, "DEA", "DEAs")} en ${cities}`;
  const description = `Directorio de ${counted(totalAeds, "desfibrilador (DEA)", "desfibriladores (DEA)")} en ${country.name}, distribuidos en ${regions} y ${cities}. Encuentra el más cercano.`;

  return {
    title,
    description,
    alternates: { canonical: `/locations/${slug}` },
    openGraph: {
      title,
      description,
      url: `/locations/${slug}`,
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

  const { communities, otherLocalities, totalAeds, totalCities } = await getCountryStats(
    country.code
  );

  const regionLabel =
    communities.length === 1 ? regionLabelSingular : isSpain ? "comunidades autónomas" : "regiones";
  const regions = countedRegions(communities.length, isSpain);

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
    name: `Desfibriladores en ${country.name} por ${regionLabelSingular}`,
    numberOfItems: communities.length,
    itemListElement: communities.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      url: `https://deamap.es${communityPath(slug, c.slug)}`,
      name: `Desfibriladores en ${c.name}`,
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
          <p className="text-xl text-blue-100 mb-6 max-w-2xl">
            Directorio completo de desfibriladores (DEA) por {regionLabelSingular}. Localiza el más
            cercano a tu ubicación.
          </p>

          <div className="flex flex-wrap gap-4">
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Heart className="w-5 h-5 text-red-300" />
              <span className="font-semibold text-lg">{formatNumber(totalAeds)}</span>
              <span className="text-blue-200">
                {totalAeds === 1 ? "DEA registrado" : "DEAs registrados"}
              </span>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Building2 className="w-5 h-5 text-yellow-300" />
              <span className="font-semibold text-lg">{formatNumber(communities.length)}</span>
              <span className="text-blue-200">{regionLabel}</span>
            </div>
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
        <h2 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
          <Globe className="w-6 h-6 text-blue-600" />
          {isSpain ? "Comunidades Autónomas" : "Regiones"}
        </h2>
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

        {otherLocalities.length > 0 && (
          <section className="mt-10">
            <h2 className="text-xl font-bold text-gray-900 mb-4">Otras localidades</h2>
            <ul className="flex flex-wrap gap-2">
              {otherLocalities.map((c) => (
                <li key={c.slug}>
                  <Link
                    href={communityPath(slug, c.slug)}
                    className="inline-flex items-center gap-1 bg-white border border-gray-200 text-gray-700 text-sm px-3 py-1 rounded-full hover:border-blue-300"
                  >
                    {c.name}
                    <span className="text-gray-500 text-xs">({formatNumber(c.totalAeds)})</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* SEO Content */}
        <section className="mt-12 bg-white rounded-xl border border-gray-200 p-8">
          <div className="prose prose-gray max-w-none">
            <h2>Mapa de desfibriladores en {country.name}</h2>
            <p>
              {country.name} cuenta con{" "}
              <strong>
                {counted(
                  totalAeds,
                  "desfibrilador externo automático (DEA)",
                  "desfibriladores externos automáticos (DEA)"
                )}
              </strong>{" "}
              registrados en DeaMap, distribuidos en <strong>{regions}</strong> y{" "}
              <strong>{counted(totalCities, "ciudad", "ciudades")}</strong>.{" "}
              {isSpain ? "Las comunidades" : "Las regiones"} con mayor cobertura son{" "}
              {communities.slice(0, 3).map((c, i) => (
                <span key={c.slug}>
                  {i > 0 && (i === 2 ? " y " : ", ")}
                  <Link
                    href={communityPath(slug, c.slug)}
                    className="text-blue-600 hover:underline"
                  >
                    {c.name}
                  </Link>{" "}
                  ({counted(c.totalAeds, "DEA", "DEAs")})
                </span>
              ))}
              .
            </p>
            <p>
              Un desfibrilador externo automático (DEA) es un dispositivo portátil que puede salvar
              vidas durante una parada cardíaca súbita. Por cada minuto sin desfibrilación, las
              posibilidades de supervivencia disminuyen un 10%.{" "}
              <Link href="/" className="text-blue-600 hover:underline">
                Usa nuestro mapa interactivo
              </Link>{" "}
              para encontrar el desfibrilador más cercano, o{" "}
              <Link href="/dea/new-simple" className="text-blue-600 hover:underline">
                colabora añadiendo un DEA
              </Link>
              .
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
