import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import DeaDetailClient from "@/app/dea/[id]/DeaDetailClient";

vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "aed-1" }),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));

const aed = {
  id: "aed-1",
  name: "Farmacia Sol & Mar #2",
  latitude: 37.38,
  longitude: -5.98,
  published_at: "2026-01-15T10:00:00.000Z",
  publication_mode: "LOCATION_ONLY",
  location: {
    street_type: "Calle",
    street_name: "Inventada",
    street_number: "7",
    postal_code: "41001",
    city_name: "Sevilla",
    district_name: null,
    access_instructions: null,
  },
  schedule: { has_24h_surveillance: false, weekday_opening: "09:00", weekday_closing: "21:00" },
  images: [],
};

async function showRecord(changes: Record<string, unknown> = {}) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, data: { ...aed, ...changes } }),
    })
  );
  render(<DeaDetailClient />);
  await screen.findByText("Reportar un problema");
}

describe("DeaDetailClient", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("shouldOpenAnEmailAboutThisDefibrillatorWhenReportingAProblem", async () => {
    await showRecord();

    const link = screen.getByRole("link", { name: /Reportar un problema/ });
    const url = new URL(link.getAttribute("href")!);

    expect(url.protocol).toBe("mailto:");
    expect(url.pathname).toBe("info@globalemergency.online");
    expect(url.searchParams.get("subject")).toBe("Problema con el DEA Farmacia Sol & Mar #2");
    expect(url.searchParams.get("body")).toContain("https://deamap.es/dea/aed-1\n");
  });

  it("shouldShowTheCityOfTheDefibrillatorWhenItIsNotInMadrid", async () => {
    await showRecord();

    expect(screen.getByText("Calle Inventada, 7")).toBeInTheDocument();
    expect(screen.getByText("41001 Sevilla")).toBeInTheDocument();
    expect(screen.queryByText(/Madrid/)).not.toBeInTheDocument();
  });

  it("shouldNotShowNullsOrLooseCommasWhenTheAddressIsIncomplete", async () => {
    await showRecord({
      location: { ...aed.location, street_type: null, street_number: null, postal_code: null },
    });

    expect(screen.getByText("Inventada")).toBeInTheDocument();
    expect(screen.getByText("Sevilla")).toBeInTheDocument();
  });

  it("shouldNotClaimFreeAccessOrARecentCheckWhenItIsUnknown", async () => {
    await showRecord();

    expect(screen.getByText("Sin información sobre el acceso")).toBeInTheDocument();
    expect(screen.getByText(/Última verificación:/)).toHaveTextContent("Sin verificar");
    expect(screen.queryByText(/Acceso Público/)).not.toBeInTheDocument();
    expect(screen.queryByText(/15\/1\/2026/)).not.toBeInTheDocument();
  });

  it("shouldShowRestrictedAccessAndTheLastCheckWhenTheyAreKnown", async () => {
    await showRecord({
      last_verified_at: "2026-03-20T10:00:00.000Z",
      schedule: { ...aed.schedule, has_restricted_access: true },
    });

    expect(screen.getByText("Acceso restringido")).toBeInTheDocument();
    expect(screen.getByText(/Última verificación:/)).toHaveTextContent("20/3/2026");
  });
});
