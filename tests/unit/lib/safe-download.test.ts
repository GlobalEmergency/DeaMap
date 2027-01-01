import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

const { get, lookup } = vi.hoisted(() => ({ get: vi.fn(), lookup: vi.fn() }));
vi.mock("node:https", async (original) => {
  const real = (await original()) as { default: object };
  return { ...real, default: { ...real.default, get } };
});
vi.mock("node:dns", async (original) => {
  const real = (await original()) as object;
  return { ...real, default: { ...real, lookup }, lookup };
});

import { assertSafeUrl, isPublicAddress, publicLookup, safeDownload } from "@/lib/safe-download";

interface Answer {
  status?: number;
  headers?: Record<string, string>;
  body?: string;
}

/** Answers each request with the next item, without touching the network. */
function serve(...answers: Answer[]) {
  get.mockImplementation((_url, _options, onResponse) => {
    const { status = 200, headers = {}, body = "" } = answers.shift() ?? {};
    const response = Object.assign(new EventEmitter(), {
      statusCode: status,
      headers,
      destroy: vi.fn(),
    });
    void Promise.resolve().then(() => {
      onResponse(response);
      if (body) response.emit("data", Buffer.from(body));
      response.emit("end");
    });
    return new EventEmitter();
  });
}

describe("safeDownload", () => {
  beforeEach(() => {
    get.mockReset();
    lookup.mockReset();
  });

  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.31.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "fe80::1",
    "fd00:ec2::254",
    "::ffff:127.0.0.1",
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "2001:db8::1",
    "no-es-una-ip",
  ])("%s is not public", (address) => expect(isPublicAddress(address)).toBe(false));

  it.each(["1.1.1.1", "172.32.0.1", "2606:4700:4700::1111", "2a00:1450:4003::1"])(
    "%s is public",
    (address) => expect(isPublicAddress(address)).toBe(true)
  );

  it.each([
    "http://example.com/a.jpg",
    "file:///etc/passwd",
    "data:image/png;base64,AAAA",
    "https://user:pass@example.com/a.jpg",
    "https://example.com:8443/a.jpg",
    "https://127.0.0.1/a.jpg",
    "https://2130706433/a.jpg",
    "https://0x7f.1/a.jpg",
    "https://[::1]/a.jpg",
    "https://[::ffff:169.254.169.254]/",
    "pending",
  ])("does not even connect to %s", async (url) => {
    expect(() => assertSafeUrl(url)).toThrow();
    await expect(safeDownload(url)).rejects.toThrow("no está permitida");
    expect(get).not.toHaveBeenCalled();
  });

  it("rejects a name if any of its addresses is internal", async () => {
    const resolve = (addresses: string[], all: boolean) => {
      lookup.mockImplementation((_host, _options, callback) =>
        callback(
          null,
          addresses.map((address) => ({ address, family: 4 }))
        )
      );
      return new Promise((done) =>
        publicLookup("example.com", { all }, (error, address) => done(error ?? address))
      );
    };
    expect(await resolve(["1.1.1.1", "10.0.0.1"], false)).toBeInstanceOf(Error);
    expect(await resolve([], true)).toBeInstanceOf(Error);
    expect(await resolve(["1.1.1.1"], false)).toBe("1.1.1.1");
    expect(await resolve(["1.1.1.1"], true)).toEqual([{ address: "1.1.1.1", family: 4 }]);
  });

  it("always connects with the checked name resolution", async () => {
    serve({ body: "foto", headers: { "content-type": "image/png" } });
    const result = await safeDownload("https://example.com/a.png");
    expect(result).toMatchObject({ status: 200, contentType: "image/png" });
    expect(result.buffer.toString()).toBe("foto");
    expect(get.mock.calls[0][1]).toMatchObject({ lookup: publicLookup, agent: false });
  });

  it.each(["https://169.254.169.254/latest", "http://example.com/", "https://localhost:3000/"])(
    "does not follow a redirect to %s",
    async (location) => {
      serve({ status: 302, headers: { location } });
      await expect(safeDownload("https://example.com/a")).rejects.toThrow("no está permitida");
      expect(get).toHaveBeenCalledTimes(1);
    }
  );

  it("follows safe redirects, a few, without giving the cookie to another host", async () => {
    serve({ status: 302, headers: { location: "https://cdn.example.com/b" } }, { body: "b" });
    await safeDownload("https://example.com/a", { cookie: "x=1" });
    expect(get.mock.calls[0][1].headers.Cookie).toBe("x=1");
    expect(get.mock.calls[1][1].headers.Cookie).toBeUndefined();

    serve(...Array.from({ length: 9 }, () => ({ status: 302, headers: { location: "/otra" } })));
    await expect(safeDownload("https://example.com/a")).rejects.toThrow("redirecciones");
  });

  it("applies the extra restriction to redirects and stops at the size limit", async () => {
    serve({ status: 302, headers: { location: "https://otro.example.org/" } });
    const allow = (url: URL) => url.host === "example.com";
    await expect(safeDownload("https://example.com/a", { allow })).rejects.toThrow();
    serve({ body: "demasiado" });
    await expect(safeDownload("https://example.com/a", { maxBytes: 3 })).rejects.toThrow("grande");
    serve({ headers: { "content-length": "999" } });
    await expect(safeDownload("https://example.com/a", { maxBytes: 3 })).rejects.toThrow("grande");
  });
});
