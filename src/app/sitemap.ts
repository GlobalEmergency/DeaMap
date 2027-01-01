import type { MetadataRoute } from "next";

import { communityPath, countryFromCode, countryPath } from "@/lib/geography";
import { GUIDE_SLUGS } from "@/lib/guides";
import { citiesOf, cityPlacePath, regionsOf } from "@/lib/places";
import { getPlaceIndex } from "@/lib/places-data";

/** Google sitemap limit: max 50,000 URLs per file */
const MAX_SITEMAP_URLS = 50_000;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = "https://deamap.es";

  const staticPages: MetadataRoute.Sitemap = [
    {
      url: `${baseUrl}/colabora`,
      lastModified: new Date("2026-11-01"),
      changeFrequency: "monthly",
      priority: 0.8,
    },
    { url: `${baseUrl}/app`, changeFrequency: "monthly", priority: 0.9 },
    ...GUIDE_SLUGS.map((slug) => ({
      url: `${baseUrl}/guia/${slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    { url: baseUrl, lastModified: new Date(), changeFrequency: "daily", priority: 1 },
    {
      url: `${baseUrl}/locations`,
      lastModified: new Date(),
      changeFrequency: "weekly",
      priority: 0.9,
    },
  ];

  // A database failure propagates: a sitemap without its cities must not be served or cached.
  const countries = [...(await getPlaceIndex()).values()];
  // Localities without a known region are not listed.
  const regions = countries.flatMap((country) =>
    regionsOf(country)
      .filter((region) => region.primary)
      .map((region) => ({ country: countryFromCode(country.code), region }))
  );

  const countryPages: MetadataRoute.Sitemap = countries.map(({ code }) => ({
    url: `${baseUrl}${countryPath(countryFromCode(code))}`,
    lastModified: new Date(),
    changeFrequency: "weekly" as const,
    priority: 0.9,
  }));

  const regionPages: MetadataRoute.Sitemap = regions.map(({ country, region }) => ({
    url: `${baseUrl}${communityPath(country.slug, region.slug)}`,
    lastModified: new Date(),
    changeFrequency: "weekly" as const,
    priority: 0.85,
  }));

  const budget = MAX_SITEMAP_URLS - staticPages.length - countryPages.length - regionPages.length;
  const cityPages: MetadataRoute.Sitemap = regions
    .flatMap(({ region }) => citiesOf(region))
    .sort((a, b) => b.count - a.count)
    .slice(0, budget)
    .map((city) => ({
      url: `${baseUrl}${cityPlacePath(city)}`,
      lastModified: new Date(),
      changeFrequency: "weekly" as const,
      priority: 0.8,
    }));

  return [...staticPages, ...countryPages, ...regionPages, ...cityPages];
}
