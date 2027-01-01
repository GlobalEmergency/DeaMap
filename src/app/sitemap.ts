import type { MetadataRoute } from "next";

import { communityPath, countryFromCode, countryPath } from "@/lib/geography";
import { GUIDES } from "@/lib/guides";
import { citiesOf, cityPlacePath, latest, regionsOf, type CityPlace } from "@/lib/places";
import { getPlaceIndex } from "@/lib/places-data";

/** Google sitemap limit: max 50,000 URLs per file */
const MAX_SITEMAP_URLS = 50_000;

/** Cities with less stay open, linked and indexable, but are not announced. */
const MIN_LISTED_AEDS = 3;

/** The newest data of a group of cities; no date at all when none is known. */
const dated = (cities: CityPlace[]) => {
  const newest = cities.reduce<string | null>((max, city) => latest(max, city.updatedAt), null);
  return newest ? { lastModified: new Date(newest) } : {};
};

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const baseUrl = "https://deamap.es";

  // A database failure propagates: a sitemap without its cities must not be served or cached.
  const countries = [...(await getPlaceIndex()).values()];
  const regions = countries.flatMap((country) =>
    regionsOf(country).map((region) => ({ country: countryFromCode(country.code), region }))
  );
  const cities = regions.flatMap(({ region }) => citiesOf(region));

  // Only dates that are known: a made up "today" teaches search engines to ignore them all.
  const staticPages: MetadataRoute.Sitemap = [
    {
      url: `${baseUrl}/colabora`,
      lastModified: new Date("2026-11-01"),
      changeFrequency: "monthly",
      priority: 0.8,
    },
    { url: `${baseUrl}/app`, changeFrequency: "monthly", priority: 0.9 },
    ...GUIDES.map((guide) => ({
      url: `${baseUrl}/guia/${guide.slug}`,
      lastModified: new Date(guide.modifiedAt),
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
    { url: baseUrl, changeFrequency: "daily", priority: 1 },
    {
      url: `${baseUrl}/locations`,
      ...dated(cities),
      changeFrequency: "weekly",
      priority: 0.9,
    },
  ];

  const countryPages: MetadataRoute.Sitemap = countries.map((country) => ({
    url: `${baseUrl}${countryPath(countryFromCode(country.code))}`,
    ...dated(regionsOf(country).flatMap(citiesOf)),
    changeFrequency: "weekly" as const,
    priority: 0.9,
  }));

  // A locality without a known region has no region page of its own.
  const regionPages: MetadataRoute.Sitemap = regions
    .filter(({ region }) => region.primary)
    .map(({ country, region }) => ({
      url: `${baseUrl}${communityPath(country.slug, region.slug)}`,
      ...dated(citiesOf(region)),
      changeFrequency: "weekly" as const,
      priority: 0.85,
    }));

  const budget = MAX_SITEMAP_URLS - staticPages.length - countryPages.length - regionPages.length;
  const cityPages: MetadataRoute.Sitemap = cities
    .filter((city) => city.count >= MIN_LISTED_AEDS)
    .sort((a, b) => b.count - a.count)
    .slice(0, budget)
    .map((city) => ({
      url: `${baseUrl}${cityPlacePath(city)}`,
      ...dated([city]),
      changeFrequency: "weekly" as const,
      priority: 0.8,
    }));

  return [...staticPages, ...countryPages, ...regionPages, ...cityPages];
}
