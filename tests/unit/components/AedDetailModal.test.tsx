import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import AedDetailModal from "@/components/AedDetailModal";
import type { Aed } from "@/types/aed";

vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => ({
    trackDeaImageView: vi.fn(),
    trackDeaPhoneClick: vi.fn(),
    trackExternalLink: vi.fn(),
    trackButtonClick: vi.fn(),
  }),
}));

function showModal(establishmentType: string | null) {
  const aed = {
    id: "aed-1",
    code: "PRUEBA-1",
    name: "Equipo de prueba",
    establishment_type: establishmentType,
    latitude: 37.38,
    longitude: -5.98,
    location: { street_type: "Calle", street_name: "Inventada", postal_code: "41001" },
    images: [],
  } as unknown as Aed;

  const { container } = render(<AedDetailModal aed={aed} isOpen onClose={vi.fn()} />);
  return container.querySelector("span.rounded-full");
}

describe("AedDetailModal", () => {
  it("shouldShowTheEstablishmentTypeWhenItIsKnown", () => {
    expect(showModal("Farmacia")).toHaveTextContent("Farmacia");
  });

  it.each([null, "", "   "])("shouldNotShowTheTypeLabelWhenTheTypeIs %j", (type) => {
    expect(showModal(type)).not.toBeInTheDocument();
  });
});
