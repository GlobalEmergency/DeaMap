import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { describe, expect, it, vi } from "vitest";

import VerifyPage from "@/app/verify/[id]/page";

const auth = { user: { id: "u", role: "ADMIN" }, loading: false };
const router = { push: vi.fn() };
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));

describe("end of a verification", () => {
  it("shows which photos could not be processed and stays on the screen", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        globalThis.Response.json(
          url.endsWith("/complete")
            ? { warnings: ["Imagen i0: La dirección no está permitida"] }
            : {
                aed: { id: "d1", name: "Sitio", images: [], location: {} },
                validation: { id: "v", data: { current_step: "review" } },
                current_step: "review",
              }
        )
      )
    );
    await act(async () => {
      render(
        <Suspense>
          <VerifyPage params={Promise.resolve({ id: "d1" })} />
        </Suspense>
      );
    });
    fireEvent.click(await screen.findByRole("button", { name: /Completar|Publicar|Finalizar/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent("La dirección no está permitida");
    expect(screen.queryByText("Redirigiendo a la lista...")).toBeNull();
    await act(() => new Promise((resolve) => setTimeout(resolve, 2200)));
    expect(router.push).not.toHaveBeenCalled();
  });
});
