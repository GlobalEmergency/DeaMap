// @vitest-environment node
import { execFile } from "node:child_process";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { afterEach, describe, expect, it } from "vitest";

let server: Server;

interface Site {
  /** Times each address answers 500 before answering well. */
  failures?: Record<string, number>;
  /** A wrong body served one time only, before the good page. */
  once?: Record<string, string>;
  sitemap?: string[];
  links?: string[];
  /** Addresses whose connection is cut, once per appearance. */
  drop?: string[];
}

function pageOf(path: string, links: string[]) {
  const canonical = path.startsWith("/locations/") ? `<link rel="canonical" href="${path}">` : "";
  const anchors = path === "/locations" ? links.map((l) => `<a href="${l}">x</a>`).join("") : "";
  return `<title>${path}</title><meta name="description" content="${path}">${canonical}${anchors}`;
}

async function check({
  failures = {},
  once = {},
  sitemap = ["/a", "/b"],
  links = [],
  drop = [],
}: Site) {
  const drops = [...drop];
  const left = { ...failures };
  const first = { ...once };
  server = createServer((request, response) => {
    const path = request.url!;
    if ((left[path] ?? 0) > 0) {
      left[path]--;
      response.statusCode = 500;
      return response.end();
    }
    if (drops.includes(path)) {
      drops.splice(drops.indexOf(path), 1);
      return request.socket.destroy();
    }
    const good =
      path === "/sitemap.xml"
        ? sitemap.map((p) => `<loc>https://deamap.es${p}</loc>`).join("")
        : pageOf(path, links);
    const body = first[path] ?? good;
    delete first[path];
    response.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;

  return new Promise<{ status: number; output: string }>((resolve) => {
    execFile(
      process.execPath,
      ["scripts/sitemap-check.mjs", `http://127.0.0.1:${port}`],
      { env: { ...process.env, RETRY_DELAY_MS: "10" }, timeout: 30_000 },
      (error, output) => resolve({ status: error ? Number(error.code) : 0, output })
    );
  });
}

describe("sitemap check", () => {
  afterEach(() => server.close());

  it("shouldReportAPassingFailureAsAVisibleWarning", async () => {
    const { status, output } = await check({ failures: { "/a": 1, "/locations": 1 } });

    expect(status).toBe(0);
    expect(output).toContain("WARN transient /a: status 500");
    expect(output).toContain("WARN transient /locations: status 500");
    expect(output).toContain("second pass: 0 permanent, 2 transient");
  });

  it("shouldNotCallPermanentAPageThatWasRightTheSecondTime", async () => {
    const path = "/locations/a";
    const wrong = `<title>${path}</title><meta name="description" content="${path}">`;

    const { status, output } = await check({
      once: { [path]: `${wrong}<link rel="canonical" href="/otra">` },
      sitemap: [path, "/b"],
    });

    expect(output).toContain(`WARN transient ${path}: canonical is /otra`);
    expect(output).toContain("0 repeated");
    expect(output).toContain("second pass: 0 permanent, 1 transient");
    expect(status).toBe(0);
  });

  it("shouldTryTwiceAlsoAPageFoundDuringTheSecondPass", async () => {
    // The page linked from /locations is only found once /locations has answered.
    const { status, output } = await check({
      failures: { "/locations": 1, "/locations/x": 1 },
      links: ["/locations/x"],
    });

    expect(output).toContain("second pass: 0 permanent, 2 transient");
    expect(status).toBe(0);
  });

  it.each([
    ["the connection is cut", { drop: ["/sitemap.xml"] }],
    ["it arrives empty", { once: { "/sitemap.xml": "" } }],
    ["it answers 500", { failures: { "/sitemap.xml": 1 } }],
  ])("shouldDownloadTheSitemapAgainWhen %s", async (_, site) => {
    const { status, output } = await check(site);

    expect(output).toContain("WARN transient /sitemap.xml");
    expect(output).toContain("sitemap: 2 checked");
    expect(status).toBe(0);
  });

  it("shouldFailWhenTheSitemapCannotBeDownloadedTwice", async () => {
    const { status } = await check({ drop: ["/sitemap.xml", "/sitemap.xml"] });

    expect(status).toBe(1);
  });

  it("shouldFailForAPageThatFailsTwice", async () => {
    const { status, output } = await check({ failures: { "/a": 1, "/b": 99 } });

    expect(status).toBe(1);
    expect(output).toContain("FAIL /b: status 500");
    expect(output).toContain("WARN transient /a: status 500");
    expect(output).toContain("second pass: 1 permanent, 1 transient");
  });
});
