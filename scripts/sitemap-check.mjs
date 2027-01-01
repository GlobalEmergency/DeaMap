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
 *
 * Across the sitemap, titles and descriptions must be unique. On location pages the JSON-LD may only
 * say what the page shows, and the links of city pages to other places must answer 200.
 *
 * Whatever fails to open is tried once more after a pause. A page that then answers well is
 * reported as a transient warning; one that fails again makes the command exit with 1.
 * CONCURRENCY and RETRY_DELAY_MS can be set in the environment.
 */

import { readFileSync } from "node:fs";

import { jsonLdMismatches, pageLinks, titleCount } from "./page-links.mjs";

const SITE = "https://deamap.es";
const CONCURRENCY = Number(process.env.CONCURRENCY) || 8;
/** Longer than a short shortage of database connections. */
const RETRY_DELAY_MS = Number(process.env.RETRY_DELAY_MS ?? 10_000);
const pause = () => new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
let permanent = 0;
let passing = 0;

/** Prints the outcome of the second pass and counts it. */
function report(warnings, failures) {
  permanent += failures.length;
  passing += warnings.length;
  for (const warning of warnings.sort()) console.log(`  WARN transient ${warning}`);
  for (const failure of failures.sort()) console.log(`  FAIL ${failure}`);
}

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

/** What each listed page says about itself; a page opened again replaces what it said before. */
const pages = new Map();

function record(path, html) {
  pages.set(path, {
    title: html.match(/<title>([^<]*)<\/title>/)?.[1] ?? "(missing)",
    description: html.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "(missing)",
    links: path.startsWith("/locations") ? pageLinks(html).map((link) => link.path) : [],
  });
}

/** The listed paths of each different title or description. */
function valuesOf(field) {
  const seen = new Map();
  for (const [path, page] of pages) seen.set(page[field], [...(seen.get(page[field]) ?? []), path]);
  return seen;
}

async function checkPage(path, response, listedPage = false) {
  if (response.status !== 200) return `status ${response.status}`;
  const html = await response.text();
  if (listedPage) record(path, html);
  if (!path.startsWith("/locations")) return null;
  const wrong = jsonLdMismatches(html);
  if (wrong.length) return `JSON-LD not visible: ${wrong.slice(0, 3).join(", ")}`;
  if (/http-equiv="refresh"/i.test(html)) return "redirects with meta refresh";
  const canonical = canonicalOf(html);
  return canonical === path ? null : `canonical is ${canonical}`;
}

async function checkListed(path) {
  return { error: await checkPage(path, await get(path), true) };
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

/** A page reached by a link must answer directly, whether or not the sitemap lists it. */
async function checkListedLink(path) {
  return { error: await checkPage(path, await get(path)) };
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
      await response.arrayBuffer();
      return `status ${response.status}`;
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
      const error = await visit(path).catch((reason) => reason.message);
      if (error) failures.push({ path, error });
      active--;
    }
  };
  const walk = () => Promise.all(Array.from({ length: CONCURRENCY }, worker));
  await walk();

  // Second pass: a page that now answers is read as usual, and the walk goes on from it. Pages
  // found only then get their own second try in the next round.
  const warnings = [];
  const broken = [];
  while (failures.length) {
    const first = failures.splice(0);
    await pause();
    for (const { path, error } of first) {
      const again = await visit(path).catch((reason) => reason.message);
      if (again) broken.push(`${path}: ${again}`);
      else warnings.push(`${path}: ${error}`);
    }
    await walk();
  }

  for (const { from, path, count } of cards) {
    if (announced.has(path) && announced.get(path) !== count) {
      broken.push(`${from} -> ${path}: card ${count}, page ${announced.get(path)}`);
    }
  }
  const cityCards = cards.filter((card) => card.path.split("/").length === 5).length;
  console.log(
    `links: ${seen.size} pages, ${cards.length} cards (${cityCards} of cities), ` +
      `${broken.length} failed, ${warnings.length} transient`
  );
  report(warnings, broken);
}

async function checkAll(label, paths, check) {
  const first = [];
  const redirects = [];
  const attempt = async (path) => {
    try {
      return await check(path);
    } catch (error) {
      return { error: error.message };
    }
  };
  // Counted once per address, whichever pass it was that answered.
  const settle = (path, { target }) => target && redirects.push(`${path} -> ${target}`);
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const path = paths[next++];
      const outcome = await attempt(path);
      if (outcome.error) first.push({ path, error: outcome.error });
      else settle(path, outcome);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));

  const warnings = [];
  const broken = [];
  if (first.length) await pause();
  for (const { path, error } of first) {
    const again = await attempt(path);
    settle(path, again);
    if (again.error) broken.push(`${path}: ${again.error}`);
    else warnings.push(`${path}: ${error}`);
  }

  console.log(
    `${label}: ${paths.length} checked, ${redirects.length} permanent redirects, ` +
      `${broken.length} failed, ${warnings.length} transient`
  );
  report(warnings, broken);
  if (process.env.SHOW_REDIRECTS) for (const line of redirects.sort()) console.log(`  ${line}`);
}

/** The listed paths; a failed or empty download is an error. */
async function readSitemap() {
  const response = await get("/sitemap.xml");
  if (response.status !== 200) throw new Error(`status ${response.status}`);
  const found = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)];
  if (found.length === 0) throw new Error("no URLs");
  return found.map((m) => pathOf(m[1]));
}

const listed = await readSitemap().catch(async (first) => {
  console.log(`  WARN transient /sitemap.xml: ${first.message}`);
  passing++;
  await pause();
  return readSitemap().catch((error) => {
    console.error(`sitemap.xml: ${error.message}`);
    process.exit(1);
  });
});

await checkAll("sitemap", listed, checkListed);
for (const [label, seen] of [
  ["titles", valuesOf("title")],
  ["descriptions", valuesOf("description")],
]) {
  const repeated = [...seen].filter(([, paths]) => paths.length > 1);
  console.log(`${label}: ${seen.size} different, ${repeated.length} repeated`);
  for (const [value, paths] of repeated.slice(0, 10)) console.log(`  FAIL "${value}": ${paths}`);
  permanent += repeated.length;
}
const linked = new Set([...pages.values()].flatMap((page) => page.links));
const unlisted = [...linked].filter((path) => !listed.includes(path));
await checkAll("linked, not listed", unlisted, checkListedLink);
await checkLinks();
if (extraFile) {
  const extra = readFileSync(extraFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((url) => pathOf(url));
  await checkAll("extra", extra, checkExtra);
}
console.log(`second pass: ${permanent} permanent, ${passing} transient`);
process.exitCode = permanent ? 1 : 0;
