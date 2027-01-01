import { Heart, MapPin, ArrowRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, permanentRedirect } from "next/navigation";

import { communityPath, countryPath } from "@/lib/geography";
import { safeJsonLd } from "@/lib/json-ld";
import {
  citiesOf,
  cityPlacePath,
  counted,
  formatNumber,
  resolveRegionPage,
  withPage,
  type RegionPlaces,
} from "@/lib/places";
import { getPlaceIndex } from "@/lib/places-data";

interface Props {
  params: Promise<{ country: string; region: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}

const listCities = (region: RegionPlaces) =>
  citiesOf(region).map((city) => ({
    city_name: city.name,
    count: city.count,
    path: cityPlacePath(city),
  }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { country: countrySlug, region: regionSlug } = await params;
  const resolved = resolveRegionPage(await getPlaceIndex(), countrySlug, regionSlug);
  if (resolved.type !== "ok") return { title: "Región no encontrada | DeaMap" };
  const { country, region } = resolved;

  const cities = listCities(region);
  const totalCount = cities.reduce((sum, c) => sum + c.count, 0);

  const inCities = counted(cities.length, "ciudad", "ciudades");
  const title = `Desfibriladores en ${region.name} — ${counted(totalCount, "DEA", "DEAs")} en ${inCities}`;
  const description = `Encuentra ${counted(totalCount, "desfibrilador (DEA)", "desfibriladores (DEA)")} en ${region.name}, ${country.name}. Directorio de ${inCities} con ubicaciones y horarios de acceso.`;
  const canonical = resolved.path;

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      type: "article",
      url: canonical,
      images: [{ url: "/og-image.png", alt: title }],
    },
    twitter: { card: "summary_large_image", title, description, images: ["/og-image.png"] },
  };
}

export default async function RegionPage({ params, searchParams }: Props) {
  const { country: countrySlug, region: regionSlug } = await params;
  const resolved = resolveRegionPage(await getPlaceIndex(), countrySlug, regionSlug);
  if (resolved.type === "redirect") {
    permanentRedirect(withPage(resolved.to, (await searchParams).page));
  }
  if (resolved.type === "notfound") notFound();
  const { country, region } = resolved;

  const regionName = region.name;
  const cities = listCities(region);
  const totalCount = cities.reduce((sum, c) => sum + c.count, 0);
  const avg = cities.length > 0 ? Math.round(totalCount / cities.length) : 0;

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
        name: regionName,
        item: `https://deamap.es${communityPath(countrySlug, regionSlug)}`,
      },
    ],
  };

  const itemListLd =
    cities.length > 0
      ? {
          "@context": "https://schema.org",
          "@type": "ItemList",
          name: `Desfibriladores en ${regionName} por ciudad`,
          numberOfItems: cities.length,
          itemListElement: cities.map((c, i) => ({
            "@type": "ListItem",
            position: i + 1,
            url: `https://deamap.es${c.path}`,
            name: `Desfibriladores en ${c.city_name}`,
          })),
        }
      : null;

  const topCity = cities[0];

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
          <div className="flex flex-wrap items-center gap-2 text-blue-200 text-sm mb-4">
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
            <span className="text-white">{regionName}</span>
          </div>

          <h1 className="text-4xl md:text-5xl font-bold mb-4 break-words">
            Desfibriladores en {regionName}
          </h1>
          <p className="text-xl text-blue-100 mb-6 max-w-2xl">
            {totalCount > 0
              ? `${counted(totalCount, "desfibrilador (DEA)", "desfibriladores (DEA)")} en ${counted(cities.length, "ciudad", "ciudades")} de ${regionName}.`
              : `Directorio de desfibriladores en ${regionName}. Próximamente con datos actualizados.`}
          </p>

          <div className="flex flex-wrap gap-4">
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <Heart className="w-5 h-5 text-red-300" />
              <span className="font-semibold text-lg">{formatNumber(totalCount)}</span>
              <span className="text-blue-200">
                {totalCount === 1 ? "DEA registrado" : "DEAs registrados"}
              </span>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-lg px-4 py-3 flex items-center gap-2">
              <MapPin className="w-5 h-5 text-green-300" />
              <span className="font-semibold text-lg">{formatNumber(cities.length)}</span>
              <span className="text-blue-200">{cities.length === 1 ? "ciudad" : "ciudades"}</span>
            </div>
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

      {/* City List */}
      <div className="container mx-auto px-4 max-w-5xl py-8">
        {cities.length > 0 ? (
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {cities.map(({ city_name, count, path }) => (
              <Link
                key={path}
                href={path}
                className="min-w-0 bg-white rounded-lg border border-gray-200 p-4 hover:shadow-md transition-all hover:border-blue-300 group flex items-center justify-between"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <MapPin className="w-5 h-5 text-blue-600 flex-shrink-0" />
                  <div className="min-w-0">
                    <h3 className="font-semibold text-gray-900 group-hover:text-blue-600 transition-colors truncate">
                      {city_name}
                    </h3>
                    <p className="text-sm text-gray-500">
                      {counted(count, "desfibrilador", "desfibriladores")}
                    </p>
                  </div>
                </div>
                <ArrowRight className="w-4 h-4 text-gray-400 group-hover:text-blue-600 transition-colors flex-shrink-0" />
              </Link>
            ))}
          </div>
        ) : (
          <div className="text-center py-12">
            <MapPin className="w-12 h-12 text-gray-300 mx-auto mb-4" />
            <h2 className="text-xl font-semibold text-gray-700 mb-2">
              Aún no hay desfibriladores registrados en {regionName}
            </h2>
            <p className="text-gray-500 mb-6">
              Estamos ampliando nuestra cobertura. Si conoces la ubicación de un DEA en {regionName}
              , puedes añadirlo.
            </p>
            <Link
              href="/dea/new-simple"
              className="inline-flex items-center gap-2 bg-blue-600 text-white px-6 py-3 rounded-lg hover:bg-blue-700 transition-colors font-medium"
            >
              <MapPin className="w-4 h-4" />
              Agregar un DEA
            </Link>
          </div>
        )}

        {/* SEO Content with stats */}
        <section className="mt-12 bg-white rounded-xl border border-gray-200 p-8">
          <div className="prose prose-gray max-w-none">
            <h2>Desfibriladores (DEA) en {regionName}</h2>
            <p>
              {regionName} cuenta con{" "}
              <strong>
                {counted(
                  totalCount,
                  "desfibrilador externo automático (DEA)",
                  "desfibriladores externos automáticos (DEA)"
                )}
              </strong>{" "}
              registrados en DeaMap
              {cities.length > 0 && (
                <>
                  , distribuidos en <strong>{counted(cities.length, "ciudad", "ciudades")}</strong>
                </>
              )}
              . Esto supone una media de <strong>{counted(avg, "DEA", "DEAs")} por ciudad</strong>.
              {topCity && (
                <>
                  {" "}
                  La ciudad con mayor cobertura es{" "}
                  <Link href={topCity.path} className="text-blue-600 hover:underline">
                    {topCity.city_name}
                  </Link>{" "}
                  con {counted(topCity.count, "desfibrilador", "desfibriladores")}.
                </>
              )}
            </p>
            <p>
              Un desfibrilador externo automático (DEA) es un dispositivo portátil que puede salvar
              vidas durante una parada cardíaca. Por cada minuto sin desfibrilación, las
              posibilidades de supervivencia disminuyen un 10%.
            </p>
            <h3>¿Qué hacer en caso de emergencia cardíaca en {regionName}?</h3>
            <ol>
              <li>
                <strong>Llama al 112</strong> inmediatamente.
              </li>
              <li>
                Inicia la <strong>reanimación cardiopulmonar (RCP)</strong>.
              </li>
              <li>
                Pide a alguien que busque el <strong>desfibrilador más cercano</strong> usando
                DeaMap.
              </li>
              <li>Sigue las instrucciones del DEA: el dispositivo te guía paso a paso.</li>
            </ol>
            <p>
              <Link href="/" className="text-blue-600 hover:underline">
                Usa nuestro mapa interactivo
              </Link>{" "}
              para encontrar el desfibrilador más cercano en {regionName}, o{" "}
              <Link href="/dea/new-simple" className="text-blue-600 hover:underline">
                colabora añadiendo un DEA
              </Link>{" "}
              que no esté registrado.
            </p>
          </div>
        </section>

        {/* Back link */}
        <div className="mt-8 text-center">
          <Link
            href={countryPath(country)}
            className="inline-flex items-center gap-2 text-blue-600 hover:text-blue-700 font-medium"
          >
            Ver todas las comunidades de {country.name}
          </Link>
        </div>
      </div>
    </div>
  );
}
