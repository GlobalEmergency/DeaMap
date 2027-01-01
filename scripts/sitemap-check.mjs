#!/usr/bin/env node
/**
 * Opens every URL of the sitemap of a running site.
 *
 * Usage: node scripts/sitemap-check.mjs <baseUrl> [file with extra URLs, one per line]
 *
 * Sitemap URLs must answer 200 directly. Extra URLs may answer 200 or one permanent redirect to a
 * 200. Every location page must declare itself as canonical. Then every link of the directory,
 * country and region pages (cards and JSON-LD) must answer 200 directly, and the page it leads to
 * must announce the same number of AEDs as the card.
 */

import { readFileSync } from "node:fs";

import { pageLinks, titleCount } from "./page-links.mjs";

const SITE = "https://deamap.es";
const CONCURRENCY = 8;

const [baseArg, extraFile] = process.argv.slice(2);
if (!baseArg) {
  console.error("Usage: node scripts/sitemap-check.mjs <baseUrl> [extra-urls-file]");
  process.exit(2);
}
const base = new URL(baseArg).origin;

/** Path and query of a URL of the public site or of the site under test. */
const pathOf = (url, from = SITE) => {
  const parsed = new URL(url, from);
  return `${parsed.pathname}${parsed.search}`;
};

const get = (path) =>
  fetch(`${base}${path}`, { redirect: "manual", signal: AbortSignal.timeout(60_000) });

function canonicalOf(html) {
  const tag = html.match(/<link\b[^>]*\brel="canonical"[^>]*>/)?.[0];
  const href = tag?.match(/\bhref="([^"]*)"/)?.[1];
  return href ? pathOf(href.replaceAll("&amp;", "&")) : null;
}

async function checkPage(path, response) {
  if (response.status !== 200) return `status ${response.status}`;
  const html = await response.text();
  if (!path.startsWith("/locations")) return null;
  if (/http-equiv="refresh"/i.test(html)) return "redirects with meta refresh";
  const canonical = canonicalOf(html);
  return canonical === path ? null : `canonical is ${canonical}`;
}

async function checkListed(path) {
  return { error: await checkPage(path, await get(path)) };
}

async function checkExtra(path) {
  const response = await get(path);
  if (response.status !== 301 && response.status !== 308) {
    return { error: await checkPage(path, response) };
  }
  await response.arrayBuffer();
  const target = pathOf(response.headers.get("location") ?? "", `${base}${path}`);
  const error = await checkPage(target, await get(target));
  return { error: error && `${error} after redirect to ${target}`, target };
}

/** Links of the directory, country and region pages, followed down to the city pages. */
async function checkLinks() {
  const failures = [];
  const announced = new Map();
  const cards = [];
  const seen = new Set(["/locations"]);
  const queue = ["/locations"];
  let active = 0;

  const visit = async (path) => {
    const response = await get(path);
    if (response.status !== 200) {
      failures.push(`${path}: status ${response.status}`);
      return;
    }
    const html = await response.text();
    announced.set(path, titleCount(html.match(/<title>([^<]*)<\/title>/)?.[1] ?? ""));
    // City pages are the end of the walk.
    if (path.split("/").length > 4) return;
    for (const link of pageLinks(html)) {
      if (link.count !== null) cards.push({ from: path, ...link });
      if (!seen.has(link.path)) {
        seen.add(link.path);
        queue.push(link.path);
      }
    }
  };
  const worker = async () => {
    while (queue.length || active) {
      const path = queue.shift();
      if (!path) {
        await new Promise((resolve) => setImmediate(resolve));
        continue;
      }
      active++;
      try {
        await visit(path);
      } catch (error) {
        failures.push(`${path}: ${error.message}`);
      }
      active--;
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  for (const { from, path, count } of cards) {
    if (announced.has(path) && announced.get(path) !== count) {
      failures.push(`${from} -> ${path}: card ${count}, page ${announced.get(path)}`);
    }
  }
  const cityCards = cards.filter((card) => card.path.split("/").length === 5).length;
  console.log(
    `links: ${seen.size} pages, ${cards.length} cards (${cityCards} of cities), ${failures.length} failed`
  );
  for (const failure of failures.sort()) console.log(`  FAIL ${failure}`);
  return failures.length;
}

async function checkAll(label, paths, check) {
  const failures = [];
  const redirects = [];
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const path = paths[next++];
      try {
        const { error, target } = await check(path);
        if (error) failures.push(`${path}: ${error}`);
        if (target) redirects.push(`${path} -> ${target}`);
      } catch (error) {
        failures.push(`${path}: ${error.message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  console.log(
    `${label}: ${paths.length} checked, ${redirects.length} permanent redirects, ${failures.length} failed`
  );
  for (const failure of failures.sort()) console.log(`  FAIL ${failure}`);
  if (process.env.SHOW_REDIRECTS) for (const line of redirects.sort()) console.log(`  ${line}`);
  return failures.length;
}

const sitemap = await get("/sitemap.xml");
if (sitemap.status !== 200) {
  console.error(`sitemap.xml answered ${sitemap.status}`);
  process.exit(1);
}
const listed = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) =>
  pathOf(m[1])
);
if (listed.length === 0) {
  console.error("sitemap.xml has no URLs");
  process.exit(1);
}

let failed = await checkAll("sitemap", listed, checkListed);
failed += await checkLinks();
if (extraFile) {
  const extra = readFileSync(extraFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((url) => pathOf(url));
  failed += await checkAll("extra", extra, checkExtra);
}
process.exit(failed ? 1 : 0);
