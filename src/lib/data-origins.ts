/**
 * Data sources that feed DeaMap. A source is named only when the address configured for it belongs
 * to a known public portal, or when it is one of the named registries below; the internal name and
 * configuration of a source are never shown.
 */
export interface DataOrigin {
  label: string;
  /** Slug of the only community the source covers. */
  community?: string;
  /** Country of its records, when the source covers a single non Spanish one. */
  country?: string;
}

export const URUGUAY_HOST = "catalogodatos.gub.uy";

const PORTALS = new Map<string, DataOrigin>([
  [
    "datos.comunidad.madrid",
    { label: "datos abiertos de la Comunidad de Madrid", community: "comunidad-de-madrid" },
  ],
  [
    "analisi.transparenciacatalunya.cat",
    { label: "datos abiertos de la Generalitat de Catalunya", community: "cataluna" },
  ],
  [
    "analisis.datosabiertos.jcyl.es",
    { label: "datos abiertos de la Junta de Castilla y León", community: "castilla-y-leon" },
  ],
  ["opendata.euskadi.eus", { label: "datos abiertos del Gobierno Vasco", community: "pais-vasco" }],
  [
    "ficheiros-web.xunta.gal",
    { label: "datos abiertos de la Xunta de Galicia", community: "galicia" },
  ],
  [
    "dipcas.opendatasoft.com",
    { label: "datos abiertos de la Diputación de Castellón", community: "comunidad-valenciana" },
  ],
  [
    "datosabiertos.malaga.eu",
    { label: "datos abiertos del Ayuntamiento de Málaga", community: "andalucia" },
  ],
  [
    "www.santacruzdetenerife.es",
    { label: "datos abiertos del Ayuntamiento de Santa Cruz de Tenerife", community: "canarias" },
  ],
  ["tabular-api.data.gouv.fr", { label: "la base pública Géo’DAE de Francia (data.gouv.fr)" }],
  [
    URUGUAY_HOST,
    { label: "datos abiertos del Ministerio de Salud Pública de Uruguay", country: "UY" },
  ],
  ["data.wien.gv.at", { label: "datos abiertos de la ciudad de Viena" }],
  ["data.bs.ch", { label: "datos abiertos del cantón de Basilea-Ciudad" }],
  ["opendata.brussels.be", { label: "datos abiertos de la ciudad de Bruselas" }],
]);

/** Registries loaded from a file, without a public address, identified by their source name. */
const REGISTRIES = new Map<string, DataOrigin>([
  [
    "SAMUR - Registro Municipal",
    { label: "el registro municipal del SAMUR de Madrid", community: "comunidad-de-madrid" },
  ],
]);

export function originOf(
  sourceHost?: string | null,
  sourceName?: string | null
): DataOrigin | null {
  return PORTALS.get(sourceHost?.toLowerCase() ?? "") ?? REGISTRIES.get(sourceName ?? "") ?? null;
}

/** Host of a configured source address; the rest of it is never needed. */
export function sourceHostOf(url: unknown): string | null {
  return typeof url === "string" && URL.canParse(url) ? new URL(url).hostname.toLowerCase() : null;
}

/**
 * Country an AED is shown in: the recorded one, except for records marked as Spanish without a
 * region that come from a source covering another country.
 */
export function effectiveCountry(
  countryCode: string,
  adminLevel1: string | null | undefined,
  sourceHost: string | null | undefined,
  sourceName: string | null | undefined
): string {
  const code = countryCode.toUpperCase();
  if (code !== "ES" || adminLevel1) return code;
  return originOf(sourceHost, sourceName)?.country ?? code;
}
