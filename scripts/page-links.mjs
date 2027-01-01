/**
 * Reads the location links of a rendered page, with the number of AEDs each one announces.
 * Shared by scripts/sitemap-check.mjs and the unit tests.
 */

const SITE = "https://deamap.es";

const pathOf = (url) => {
  const parsed = new URL(url.replaceAll("&amp;", "&"), SITE);
  return `${parsed.pathname}${parsed.search}`;
};

const toNumber = (text) => Number(text.replaceAll(".", ""));

const textOf = (html) =>
  html
    .replace(/<!--.*?-->/gs, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** Count shown by a link: "12 desfibriladores", "12 DEAs" or a trailing "(12)". */
function countOf(text) {
  const match = /([\d.]+) ?(?:desfibrilador|DEA)/.exec(text) ?? /\(([\d.]+) ?\)$/.exec(text);
  return match ? toNumber(match[1]) : null;
}

/** Every link to a location page: visible anchors and JSON-LD item lists and breadcrumbs. */
export function pageLinks(html) {
  const links = [];
  for (const [, href, inner] of html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"[^>]*>(.*?)<\/a>/gs)) {
    const path = pathOf(href);
    if (path.startsWith("/locations")) links.push({ path, count: countOf(textOf(inner)) });
  }
  for (const [, json] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) {
    for (const item of JSON.parse(json).itemListElement ?? []) {
      const url = item.url ?? (typeof item.item === "string" ? item.item : null);
      if (url && pathOf(url).startsWith("/locations")) {
        links.push({ path: pathOf(url), count: null });
      }
    }
  }
  return links;
}

const decode = (text) =>
  text
    .replaceAll("&#x27;", "'")
    .replaceAll("&#39;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** What a reader sees: no scripts, no markup. */
export const visibleText = (html) =>
  decode(textOf(html.replace(/<(script|style|head)\b[^>]*>.*?<\/\1>/gs, " ")));

/**
 * JSON-LD entries that the page does not show: every listed name must be readable and every listed
 * address must be a link of the page (the last breadcrumb is the page itself).
 */
export function jsonLdMismatches(html) {
  const text = visibleText(html);
  const hrefs = new Set(
    [...html.matchAll(/<a\b[^>]*?\bhref="([^"]*)"/g)].map(([, href]) => pathOf(href))
  );
  const wrong = [];
  for (const [, json] of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) {
    const data = JSON.parse(json);
    const items = data.itemListElement ?? [];
    items.forEach((item, i) => {
      const name = item.name.replace(/^Desfibriladores en /, "");
      if (!text.includes(name.replace(/\s+/g, " ").trim())) wrong.push(`name: ${item.name}`);
      const url = item.url ?? item.item;
      const isPage = data["@type"] === "BreadcrumbList" && i === items.length - 1;
      if (url && !isPage && !hrefs.has(pathOf(url))) wrong.push(`url: ${url}`);
    });
    if (data["@type"] === "ItemList" && data.numberOfItems !== items.length) {
      wrong.push(`numberOfItems ${data.numberOfItems} with ${items.length} items`);
    }
  }
  return wrong;
}

/** Number of AEDs a location page announces in its title. */
export function titleCount(title) {
  const match = /: ([\d.]+) DEA\b/.exec(title);
  return match ? toNumber(match[1]) : null;
}
