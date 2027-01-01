import { describe, expect, it } from "vitest";

import {
  buildPlaceIndex,
  countryTotals,
  displayName,
  resolveCityPage,
  resolveCountryPage,
  resolveRegionPage,
  type PlaceRow,
} from "@/lib/places";

const row = (
  city: string,
  region: string | null = null,
  ine: string | null = null,
  count = 1,
  country = "ES"
): PlaceRow => ({
  country_code: country,
  admin_level_1: region,
  ine_code: ine,
  city_name: city,
  count,
  updated_at: null,
});

const index = buildPlaceIndex([
  row("Madrid", "Comunidad de Madrid", "07", 40),
  row("Madrid", "Comunidad de Madrid", "28", 30),
  row("Málaga", "Andalucía", null, 5),
  row("MALAGA", "Andalucía", null, 2),
  row("Valladolid", "Castilla y León", "47", 1),
  row("VALLADOLID", null, null, 9),
  row("Gandia", "Comunidad Valenciana", null, 3),
  row("Palma", "Islas Baleares", null, 3),
  row("Arroyo", "Castilla y León", null, 2),
  row("Arroyo", "Extremadura", null, 1),
  row("Arroyo", null, null, 4),
  row("Tordesillas", null, null, 2),
  row("Tordesillas", "Castilla y León", null, 2),
  row("Barcelona", "Cataluña", "08", 20),
  row("Viena", null, null, 8, "AT"),
  row("Basel", "Basilea-Ciudad", "40", 7, "CH"),
  row("Basel", "Basilea-Campiña", "40", 2, "CH"),
]);

const city = (c: string, r: string, s: string) => resolveCityPage(index, c, r, s);
const redirectTo = (to: string) => ({ type: "redirect", to: `/locations/${to}` });

describe("buildPlaceIndex", () => {
  const spain = index.get("ES")!;

  it("shouldGroupSpellingVariantsOfTheSameRegionUnderOneSlug", () => {
    const malaga = spain.regions.get("andalucia")!.cities.get("malaga")!;

    expect(malaga).toMatchObject({ name: "Málaga", count: 7 });
    expect(malaga.keys.map((k) => k.c).sort()).toEqual(["MALAGA", "Málaga"]);
  });

  it("shouldMoveProvinceCapitalsWithoutRegionToTheirCommunity", () => {
    const valladolid = spain.regions.get("castilla-y-leon")!.cities.get("valladolid")!;

    expect(valladolid).toMatchObject({ name: "Valladolid", count: 10 });
    expect(spain.regions.has("valladolid")).toBe(false);
  });

  it("shouldMoveLocalityKnownInASingleCommunity", () => {
    expect(spain.regions.get("castilla-y-leon")!.cities.get("tordesillas")!.count).toBe(4);
  });

  it("shouldKeepAmbiguousLocalityApartFromCommunities", () => {
    expect(spain.regions.get("arroyo")).toMatchObject({ primary: false, total: 4 });
  });

  it("shouldKeepExistingNamesForValencianAndBalearicCommunities", () => {
    expect(spain.regions.get("comunidad-valenciana")!.name).toBe("Comunidad Valenciana");
    expect(spain.regions.get("islas-baleares")!.name).toBe("Islas Baleares");
  });
});

describe("resolveCityPage", () => {
  it("shouldOpenTheCanonicalAddress", () => {
    expect(city("spain", "andalucia", "malaga")).toMatchObject({ type: "ok" });
    expect(city("austria", "viena", "viena")).toMatchObject({ type: "ok" });
  });

  it("shouldRedirectACityListedUnderTheWrongRegion", () => {
    expect(city("spain", "castilla-la-mancha", "madrid")).toEqual(
      redirectTo("spain/comunidad-de-madrid/madrid")
    );
    expect(city("spain", "valladolid", "valladolid")).toEqual(
      redirectTo("spain/castilla-y-leon/valladolid")
    );
    expect(city("france", "cataluna", "barcelona")).toEqual(redirectTo("spain/cataluna/barcelona"));
  });

  it("shouldRedirectUpperCaseAndAccentedAddresses", () => {
    expect(city("spain", "Andalucia", "M%C3%A1laga")).toEqual(redirectTo("spain/andalucia/malaga"));
  });

  it("shouldRedirectTheOtherSpellingOfACommunity", () => {
    expect(city("spain", "comunitat-valenciana", "gandia")).toEqual(
      redirectTo("spain/comunidad-valenciana/gandia")
    );
    expect(city("spain", "illes-balears", "palma")).toEqual(
      redirectTo("spain/islas-baleares/palma")
    );
  });

  it("shouldNeverMixHomonymsFromDifferentRegions", () => {
    const result = city("switzerland", "basilea-campina", "basel");

    expect(result.type === "ok" && result.city.count).toBe(2);
  });

  it("shouldReturnNotFoundForUnknownPlaces", () => {
    expect(city("spain", "andalucia", "atlantida")).toEqual({ type: "notfound" });
    expect(city("spain", "atlantida", "madrid")).toEqual({ type: "notfound" });
  });
});

describe("resolveRegionPage", () => {
  it("shouldRedirectAMovedLocalityPage", () => {
    expect(resolveRegionPage(index, "spain", "valladolid")).toEqual(
      redirectTo("spain/castilla-y-leon/valladolid")
    );
  });

  it("shouldKeepAmbiguousLocalityPage", () => {
    expect(resolveRegionPage(index, "spain", "arroyo")).toEqual(redirectTo("spain/arroyo/arroyo"));
  });

  it("shouldRedirectTheOtherSpellingOfACommunity", () => {
    expect(resolveRegionPage(index, "spain", "comunitat-valenciana")).toEqual(
      redirectTo("spain/comunidad-valenciana")
    );
  });

  it("shouldKeepCommunitiesWithoutData", () => {
    expect(resolveRegionPage(index, "spain", "galicia")).toMatchObject({ type: "ok" });
  });
});

describe("resolveCountryPage", () => {
  it("shouldRedirectLegacyCityAddresses", () => {
    expect(resolveCountryPage(index, "malaga")).toEqual(redirectTo("spain/andalucia/malaga"));
    // The largest of the places with that name: here, the one without a known region.
    expect(resolveCountryPage(index, "arroyo")).toEqual(redirectTo("spain/arroyo/arroyo"));
    expect(resolveCountryPage(index, "atlantida")).toEqual({ type: "notfound" });
  });
});

describe("displayName", () => {
  it.each([
    ["BAÑEZA (LA)", "La Bañeza"],
    ["CORUÑA, A", "A Coruña"],
    ["Hospitalet de Llobregat, l'", "L'Hospitalet de Llobregat"],
    ["Rozas de Madrid, Las", "Las Rozas de Madrid"],
    ["VILLAFRANCA DE LOS BARROS", "Villafranca de los Barros"],
    ["CASTELL D'ARO", "Castell d'Aro"],
    ["VITORIA-GASTEIZ", "Vitoria-Gasteiz"],
    ["Castell d'Aro, Platja d'Aro i s'Agaró", "Castell d'Aro, Platja d'Aro i s'Agaró"],
    ["Alcalá de Henares", "Alcalá de Henares"],
    ["R.A.D. (LA)", "La R.A.D."],
    ["SAN ILDEFONSO O LA GRANJA", "San Ildefonso o La Granja"],
    ["NAVARES DE EN MEDIO", "Navares de en Medio"],
    ["GROVE, O", "O Grove"],
  ])("shouldShow %s as %s", (raw, shown) => {
    expect(displayName(raw)).toBe(shown);
  });
});

describe("localities named like a community", () => {
  it("shouldNotAssignACommunityFromTheNameAlone", () => {
    const regions = buildPlaceIndex([row("Asturias", null, null, 2)]).get("ES")!.regions;

    expect(regions.get("asturias")).toBeUndefined();
    expect(regions.get("asturias-localidad")).toMatchObject({ primary: false, total: 2 });
  });

  it("shouldStayApartAndReachableWhenRecordedInOtherCommunities", () => {
    const places = buildPlaceIndex([
      row("Navarra", "Aragón"),
      row("Navarra", "Galicia"),
      row("Navarra", null, null, 5),
      row("Tudela", "Navarra"),
    ]);
    const regions = places.get("ES")!.regions;

    expect(regions.get("navarra")).toMatchObject({ primary: true, total: 1 });
    expect(regions.get("navarra-localidad")).toMatchObject({ primary: false, total: 5 });
    expect(resolveRegionPage(places, "spain", "navarra-localidad")).toEqual(
      redirectTo("spain/navarra-localidad/navarra")
    );
    expect(resolveCityPage(places, "spain", "navarra-localidad", "navarra")).toMatchObject({
      type: "ok",
    });
  });
});

describe("the same locality written in different ways", () => {
  const places = buildPlaceIndex([
    row("Rozas de Madrid, Las", "Comunidad de Madrid", null, 7),
    row("Las Rozas de Madrid", "Comunidad de Madrid", null, 2),
    row("Rozas de Madrid, Las", "Castilla-La Mancha", null, 1),
    row("Laudio/Llodio", "País Vasco", null, 6),
    row("Laudio", "País Vasco", null, 1),
    row("Toro", "Castilla y León", null, 3),
    row("El Toro", "Comunidad Valenciana", null, 1),
  ]);
  const madrid = places.get("ES")!.regions.get("comunidad-de-madrid")!;

  it("shouldShowOneCardPerLocalityInItsRegion", () => {
    expect([...madrid.cities.keys()]).toEqual(["rozas-de-madrid-las"]);
    expect(madrid.cities.get("rozas-de-madrid-las")).toMatchObject({
      name: "Las Rozas de Madrid",
      count: 9,
    });
    expect([...places.get("ES")!.regions.get("pais-vasco")!.cities.keys()]).toEqual([
      "laudiollodio",
    ]);
  });

  it("shouldRedirectTheOtherSpelling", () => {
    expect(resolveCityPage(places, "spain", "comunidad-de-madrid", "las-rozas-de-madrid")).toEqual(
      redirectTo("spain/comunidad-de-madrid/rozas-de-madrid-las")
    );
  });

  it("shouldCountEachLocalityNameOnceInTheCountry", () => {
    // Las Rozas (also a stray record elsewhere), Laudio, Toro and El Toro.
    expect(countryTotals(places.get("ES")!)).toEqual({ aeds: 21, communities: 5, cities: 4 });
  });
});

describe("names with a slash", () => {
  const regions = (rows: PlaceRow[]) => buildPlaceIndex(rows).get("ES")!.regions;

  it("shouldNotJoinTwoPlacesOnlyBecauseOfTheSlash", () => {
    const galicia = regions([
      row("Lugo/Monforte", "Galicia", null, 1),
      row("Lugo", "Galicia", null, 5),
    ]).get("galicia")!;

    expect([...galicia.cities.keys()].sort()).toEqual(["lugo", "lugomonforte"]);
  });

  it("shouldJoinAKnownOfficialBilingualName", () => {
    const basque = regions([
      row("Donostia / San Sebastián", "País Vasco", null, 5),
      row("San Sebastián", "País Vasco", null, 1),
    ]).get("pais-vasco")!;

    expect(basque.cities.size).toBe(1);
    expect(basque.total).toBe(6);
  });
});

describe("redirects of localities without a region", () => {
  const places = buildPlaceIndex([
    row("Juzbado", null, null, 1),
    row("Viena", null, null, 4, "AT"),
  ]);

  it("shouldSendTheLocalityAddressToItsOnlyCityPage", () => {
    expect(resolveRegionPage(places, "spain", "juzbado")).toEqual(
      redirectTo("spain/juzbado/juzbado")
    );
    expect(resolveCountryPage(places, "juzbado")).toEqual(redirectTo("spain/juzbado/juzbado"));
    expect(resolveRegionPage(places, "austria", "viena")).toEqual(
      redirectTo("austria/viena/viena")
    );
  });
});
