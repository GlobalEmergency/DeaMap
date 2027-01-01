/** Records without coordinates: everything that does not need a point still has to work. */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import DeaDetailClient from "@/app/dea/[id]/DeaDetailClient";
import DeaDetailPage, { generateMetadata } from "@/app/dea/[id]/page";
import AedDetailModal from "@/components/AedDetailModal";
import type { Aed } from "@/types/aed";

const db = vi.hoisted(() => ({ aed: { findUnique: vi.fn() } }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "aed-1" }),
  useRouter: () => ({ back: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    trackDeaImageView: vi.fn(),
    trackDeaPhoneClick: vi.fn(),
    trackExternalLink: vi.fn(),
    trackButtonClick: vi.fn(),
  }),
}));

const aed = {
  id: "aed-1",
  code: "PRUEBA-1",
  name: "Equipo de prueba",
  status: "PUBLISHED",
  publication_mode: "FULL",
  latitude: null,
  longitude: null,
  location: {
    street_type: "Calle",
    street_name: "Inventada",
    street_number: "7",
    postal_code: "37115",
    city_name: "Juzbado",
    district_name: null,
    access_instructions: null,
  },
  responsible: { name: "Responsable de prueba", email: "a@example.org", phone: "923000000" },
  schedule: null,
  images: [],
} as unknown as Aed;

const noStreet = { ...aed, location: { ...aed.location, street_type: "", street_name: "" } };

async function showRecord(record: Aed) {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue({ ok: true, json: async () => ({ success: true, data: record }) })
  );
  render(<DeaDetailClient />);
  await screen.findByText("Reportar un problema");
}

/** Where "Cómo llegar" goes, when it is offered. */
function directions() {
  const open = vi.fn();
  vi.stubGlobal("open", open);
  screen.queryByRole("button", { name: /Cómo llegar/ })?.click();
  return open.mock.calls[0]?.[0] as string | undefined;
}

describe("a record without coordinates", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("shouldOpenWithItsAddressAndPhonesAndNothingThatNeedsAPoint", async () => {
    await showRecord(aed);

    expect(screen.getByText("Calle Inventada, 7")).toBeInTheDocument();
    expect(screen.getByText("37115 Juzbado")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "923000000" })).toHaveAttribute(
      "href",
      "tel:923000000"
    );
    expect(screen.getByRole("link", { name: "Llamar al 112" })).toHaveAttribute("href", "tel:112");
    expect(screen.queryByRole("button", { name: /Ver en el mapa/ })).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/📍|null|undefined|NaN/);
  });

  it("shouldSearchTheAddressForDirections", async () => {
    await showRecord(aed);

    const url = new URL(directions()!);

    expect(url.pathname).toBe("/maps/dir/");
    expect(url.searchParams.get("destination")).toBe("Calle Inventada 7, 37115 Juzbado");
  });

  it("shouldOfferNoDirectionsWithoutAStreet", async () => {
    await showRecord(noStreet);

    expect(screen.queryByRole("button", { name: /Cómo llegar/ })).not.toBeInTheDocument();
  });

  it("shouldTreatZeroZeroAsNoPoint", async () => {
    await showRecord({ ...aed, latitude: 0, longitude: 0 });

    expect(screen.queryByRole("button", { name: /Ver en el mapa/ })).not.toBeInTheDocument();
    expect(new URL(directions()!).searchParams.get("destination")).toBe(
      "Calle Inventada 7, 37115 Juzbado"
    );
  });

  it("shouldNotLeadAnywhereWithABlankStreet", async () => {
    await showRecord({ ...aed, location: { ...aed.location, street_name: "  " } });

    expect(screen.queryByRole("button", { name: /Cómo llegar/ })).not.toBeInTheDocument();
  });

  it("shouldKeepTheMapAndThePointWhenThereIsOne", async () => {
    await showRecord({ ...aed, latitude: 41.06, longitude: -5.85 });

    expect(screen.getByRole("button", { name: /Ver en el mapa/ })).toBeInTheDocument();
    expect(screen.getByText(/41\.060000, -5\.850000/)).toBeInTheDocument();
    expect(new URL(directions()!).searchParams.get("destination")).toBe("41.06,-5.85");
  });

  it("shouldOpenTheMapModalToo", () => {
    render(<AedDetailModal aed={aed} isOpen onClose={vi.fn()} />);

    expect(screen.getByRole("link", { name: "923000000" })).toBeInTheDocument();
    expect(screen.queryByText(/Coordenadas/)).not.toBeInTheDocument();
    const link = screen.getByRole("link", { name: /Cómo llegar/ });
    expect(new URL(link.getAttribute("href")!).searchParams.get("query")).toBe(
      "Calle Inventada 7, 37115 Juzbado"
    );
  });

  it("shouldOfferNoDirectionsInTheModalWithoutAStreet", () => {
    render(<AedDetailModal aed={noStreet} isOpen onClose={vi.fn()} />);

    expect(screen.queryByRole("link", { name: /Cómo llegar/ })).not.toBeInTheDocument();
  });

  it("shouldDescribeItWithoutInventingAPoint", async () => {
    db.aed.findUnique.mockResolvedValue(aed);
    const params = Promise.resolve({ id: "aed-1" });

    const meta = await generateMetadata({ params });
    const page = await DeaDetailPage({ params });
    const [script] = page.props.children;
    const jsonLd = JSON.parse(script.props.dangerouslySetInnerHTML.__html);

    expect(meta.description).toContain("Calle Inventada 7, Juzbado");
    expect(jsonLd.geo).toBeUndefined();
    expect(jsonLd.address.streetAddress).toBe("Calle Inventada 7");
  });
});
