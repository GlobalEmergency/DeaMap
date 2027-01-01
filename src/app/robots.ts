import type { MetadataRoute } from "next";

/**
 * Search engines and AI assistants named explicitly, as published by each vendor. A named group
 * does not inherit from "*", so it repeats the same private exclusions.
 */
const AI_AGENTS = [
  "GPTBot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "PerplexityBot",
  "Perplexity-User",
  "Google-Extended",
  "Applebot-Extended",
  "CCBot",
];

/** The area itself, with or without parameters, and everything under it; not look-alike paths. */
const closed = (area: string) => [`${area}$`, `${area}?`, `${area}/`];

const ACCESS = {
  allow: ["/", "/api/docs", "/api/v1/openapi.json"],
  disallow: ["/admin", "/api", "/import", "/org"].flatMap(closed),
};

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      { userAgent: "*", ...ACCESS },
      { userAgent: AI_AGENTS, ...ACCESS },
    ],
    sitemap: "https://deamap.es/sitemap.xml",
  };
}
