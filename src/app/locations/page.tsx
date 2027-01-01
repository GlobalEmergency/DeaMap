import { Globe, Heart, MapPin, ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";

import { HowToUse } from "@/components/locations/HowToUse";
import { PublishedSummary } from "@/components/locations/PublishedSummary";
import { countryFromCode, countryPath } from "@/lib/geography";
import { safeJsonLd } from "@/lib/json-ld";
import { directoryMeta } from "@/lib/location-seo";
import {
  citiesOf,
  counted,
  countryTotals,
  formatNumber,
  latest,
  placeData,
  regionsOf,
} from "@/lib/places";
import { getPlaceIndex } from "@/lib/places-data";

export async function generateMetadata(): Promise<Metadata> {
  const stats = await getCountryStats();
  const total = stats.reduce((sum, s) => sum + s.aed_count, 0);
  const data = {
    streets: stats.reduce((sum, s) => sum + s.streets, 0),
    located: stats.reduce((sum, s) => sum + s.located, 0),
  };
  const { title, description } = directoryMeta(data, total, stats.length);

  return {
    title,
    description,
    alternates: { canonical: "/locations" },
    openGraph: { title, description, url: "/locations", images: [{ url: "/og-image.png" }] },
    twitter: { card: "summary_large_image", title, description, images: ["/og-image.png"] },
  };
}

interface CountryStats {
  country_code: string;
  aed_count: number;
  city_count: number;
  updated_at: string | null;
  streets: number;
  located: number;
}

async function getCountryStats(): Promise<CountryStats[]> {
  const index = await getPlaceIndex();
  return [...index.values()]
    .map((country) => {
      const totals = countryTotals(country);
      const cities = regionsOf(country).flatMap(citiesOf);
      const updated_at = cities.reduce<string | null>(
        (max, city) => latest(max, city.updatedAt),
        null
      );
      return {
        country_code: country.code,
        aed_count: totals.aeds,
        city_count: totals.cities,
        updated_at,
        ...placeData(cities),
      };
    })
    .sort((a, b) => b.aed_count - a.aed_count);
}

export default async function LocationsIndexPage() {
  const stats = await getCountryStats();
  const totalAeds = stats.reduce((sum, s) => sum + s.aed_count, 0);
  const totalCities = stats.reduce((sum, s) => sum + s.city_count, 0);

  const itemListLd = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Desfibriladores por país",
    numberOfItems: stats.length,
    itemListElement: stats
      .filter((s) => s.country_code)
      .map((s, i) => {
        const country = countryFromCode(s.country_code);
        return {
          "@type": "ListItem",
          position: i + 1,
          url: `https://deamap.es${countryPath(country)}`,
          name: `Desfibriladores en ${country.name}`,
        };
      }),
  };

  return (
    <div className="min-h-screen bg-gray-50">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: safeJsonLd(itemListLd) }}
      />

      {/* Hero */}
      <section className="bg-gradient-to-br from-blue-600 to-blue-800 text-white py-16">
        <div className="container mx-auto px-4 max-w-5xl">
          <h1 className="text-4xl md:text-5xl font-bold mb-4 break-words">
            Directorio de desfibriladores
          </h1>
          <PublishedSummary
            sentence={`En DeaMap hay ${counted(totalAeds, "desfibrilador publicado", "desfibriladores publicados")} en ${counted(totalCities, "ciudad", "ciudades")} de ${counted(stats.length, "país", "países")}.`}
            updatedAt={stats.reduce<string | null>((max, s) => latest(max, s.updated_at), null)}
            total={totalAeds}
          />
          <p className="text-sm text-blue-200 -mt-4 mb-6 max-w-2xl">
            Solo se cuentan los que tienen localidad indicada.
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
              <MapPin className="w-5 h-5 text-green-300" />
              <span className="font-semibold text-lg">{formatNumber(totalCities)}</span>
              <span className="text-blue-200">{totalCities === 1 ? "ciudad" : "ciudades"}</span>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Globe className="w-5 h-5 text-yellow-300" />
              <span className="font-semibold text-lg">{stats.length}</span>
              <span className="text-blue-200">país{stats.length !== 1 ? "es" : ""}</span>
            </div>
          </div>
        </div>
      </section>

      {/* Country List */}
      <div className="container mx-auto px-4 max-w-5xl py-8">
        <h2 className="text-2xl font-bold text-gray-900 mb-6 flex items-center gap-2">
          <Globe className="w-6 h-6 text-blue-600" />
          Países con desfibriladores
        </h2>
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {stats
            .filter((s) => s.country_code)
            .map((s) => {
              const country = countryFromCode(s.country_code);
              return (
                <Link
                  key={s.country_code}
                  href={countryPath(country)}
                  className="bg-white rounded-lg border border-gray-200 p-5 hover:shadow-md transition-all hover:border-blue-300 group"
                >
                  <div className="flex items-center justify-between mb-2">
                    <h3 className="font-semibold text-lg text-gray-900 group-hover:text-blue-600 transition-colors">
                      {country.name}
                    </h3>
                    <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-blue-600 transition-colors" />
                  </div>
                  <div className="flex gap-4 text-sm text-gray-500">
                    <span className="flex items-center gap-1">
                      <Heart className="w-3.5 h-3.5 text-red-400" />
                      {counted(s.aed_count, "DEA", "DEAs")}
                    </span>
                    <span className="flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-blue-400" />
                      {counted(s.city_count, "ciudad", "ciudades")}
                    </span>
                  </div>
                </Link>
              );
            })}
        </div>

        {/* SEO Content */}
        <section className="mt-12 bg-white rounded-xl border border-gray-200 p-8">
          <div className="place-text">
            <h2>Mapa mundial de desfibriladores</h2>
            <p>
              Elige un país para ver sus regiones y ciudades, o <Link href="/">abre el mapa</Link>{" "}
              para encontrar el más cercano. Si falta alguno,{" "}
              <Link href="/dea/new-simple">puedes añadirlo</Link>.
            </p>
            <HowToUse />
          </div>
        </section>
      </div>
    </div>
  );
}
