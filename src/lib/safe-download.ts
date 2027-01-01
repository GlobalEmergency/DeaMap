import { lookup as dnsLookup } from "node:dns";
import type { LookupFunction } from "node:net";
import { BlockList, isIP } from "node:net";
import https from "node:https";

/**
 * Downloads from addresses that someone else chose (photo links typed by the
 * public or read from a CSV). Only https on its usual port, only public
 * addresses, and every redirect goes through the same checks.
 */

const MAX_REDIRECTS = 3;
const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;

// Everything in IPv4 that is not the public Internet (IANA special-purpose registry)
const nonPublicIPv4 = new BlockList();
for (const [network, bits] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  nonPublicIPv4.addSubnet(network, bits, "ipv4");
}

// In IPv6 it is safer the other way round: only global unicast, minus the
// ranges that can carry an IPv4 address inside or are not routed
const globalIPv6 = new BlockList();
globalIPv6.addSubnet("2000::", 3, "ipv6");
const nonPublicIPv6 = new BlockList();
nonPublicIPv6.addSubnet("2001::", 23, "ipv6");
nonPublicIPv6.addSubnet("2001:db8::", 32, "ipv6");
nonPublicIPv6.addSubnet("2002::", 16, "ipv6");
nonPublicIPv6.addSubnet("3fff::", 20, "ipv6");

export function isPublicAddress(address: string): boolean {
  switch (isIP(address)) {
    case 4:
      return !nonPublicIPv4.check(address, "ipv4");
    case 6:
      return globalIPv6.check(address, "ipv6") && !nonPublicIPv6.check(address, "ipv6");
    default:
      return false;
  }
}

export class UnsafeUrlError extends Error {
  constructor(message = "La dirección no está permitida") {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

/** Throws unless the URL is plain https to a name or a public address. */
export function assertSafeUrl(value: string | URL): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new UnsafeUrlError();
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (
    url.protocol !== "https:" ||
    url.port !== "" ||
    url.username !== "" ||
    url.password !== "" ||
    (isIP(host) !== 0 && !isPublicAddress(host))
  ) {
    throw new UnsafeUrlError();
  }
  return url;
}

/**
 * Name resolution that fails if any address is not public. It runs inside the
 * connection itself, so the address checked is the address used.
 */
export const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "", 0);
    if (addresses.length === 0 || !addresses.every(({ address }) => isPublicAddress(address))) {
      return callback(new UnsafeUrlError(), "", 0);
    }
    if (options.all) return callback(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

export interface SafeDownloadOptions {
  headers?: Record<string, string>;
  /** Only sent to the first host, never after a redirect to another one. */
  cookie?: string;
  timeoutMs?: number;
  maxBytes?: number;
  /** Extra restriction, applied to the first address and to every redirect. */
  allow?: (url: URL) => boolean;
}

export interface SafeDownloadResult {
  status: number;
  contentType: string;
  buffer: Buffer;
}

interface Hop extends SafeDownloadResult {
  location?: string;
}

function requestOnce(
  url: URL,
  headers: Record<string, string>,
  maxBytes: number,
  signal: AbortSignal
): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const request = https.get(
      url,
      {
        headers: { ...headers, "Accept-Encoding": "identity" },
        lookup: publicLookup,
        agent: false,
        signal,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const contentType = response.headers["content-type"] ?? "";
        const { location } = response.headers;
        const fail = (error: Error) => {
          response.destroy();
          reject(error);
        };
        response.on("error", reject);

        if (status >= 300 && status < 400 && location) {
          response.destroy();
          return resolve({ status, contentType, location, buffer: Buffer.alloc(0) });
        }

        const tooLarge = () => fail(new Error("El archivo es demasiado grande"));
        if (Number(response.headers["content-length"] ?? 0) > maxBytes) return tooLarge();

        const chunks: Buffer[] = [];
        let size = 0;
        response.on("data", (chunk: Buffer) => {
          size += chunk.length;
          if (size > maxBytes) return tooLarge();
          chunks.push(chunk);
        });
        response.on("end", () => resolve({ status, contentType, buffer: Buffer.concat(chunks) }));
      }
    );
    request.on("error", reject);
  });
}

export async function safeDownload(
  address: string,
  {
    headers = {},
    cookie,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxBytes = DEFAULT_MAX_BYTES,
    allow = () => true,
  }: SafeDownloadOptions = {}
): Promise<SafeDownloadResult> {
  const signal = AbortSignal.timeout(timeoutMs);
  let url = assertSafeUrl(address);
  const firstHost = url.host;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!allow(url)) throw new UnsafeUrlError();
    const sent = cookie && url.host === firstHost ? { ...headers, Cookie: cookie } : headers;
    const { location, ...result } = await requestOnce(url, sent, maxBytes, signal);
    if (!location) return result;
    url = assertSafeUrl(new URL(location, url));
  }
  throw new Error("Demasiadas redirecciones");
}
