import { act, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NewSimpleDeaPage from "@/app/dea/new-simple/page";
import LoginForm from "@/components/LoginForm";
import RegisterForm from "@/components/RegisterForm";
import { keepReturnPath, returnPath } from "@/lib/return-path";

const realAuth =
  await vi.importActual<typeof import("@/contexts/AuthContext")>("@/contexts/AuthContext");
vi.mock("@/contexts/AuthContext", () => ({
  useAuth: () => ({ user: null, loading: false, refreshUser: vi.fn() }),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => new Proxy({}, { get: () => () => undefined }),
}));

const FORM = "/dea/new-simple";
const FROM_SIGN_IN = `${FORM}?retomar=1`;
const name = () => screen.queryByPlaceholderText(/Farmacia López/) as HTMLInputElement | null;
const visit = (url: string) => {
  window.history.replaceState({}, "", url);
  return render(<NewSimpleDeaPage />);
};

function typeDetails() {
  fireEvent.change(screen.getByPlaceholderText("Ej: Calle Mayor"), { target: { value: "Calle" } });
  fireEvent.change(screen.getByPlaceholderText("Madrid"), { target: { value: "Pueblo" } });
  fireEvent.click(screen.getByRole("button", { name: /Continuar/ }));
  fireEvent.change(name()!, { target: { value: "Sitio" } });
}
const signInLink = () => screen.getByRole("link", { name: "Iniciar sesión" });
/** Types something, leaves through the sign-in link and unmounts the form */
function leaveToSignIn() {
  const view = visit(FORM);
  typeDetails();
  fireEvent.click(signInLink());
  view.unmount();
}

beforeEach(() => sessionStorage.clear());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("draft of the form while signing in", () => {
  it("is written only by the sign-in link", () => {
    visit(FORM);
    typeDetails();
    expect(sessionStorage.length).toBe(0);
    fireEvent.click(signInLink());
    expect(sessionStorage.length).toBe(1);
    expect(screen.queryByRole("link", { name: "crear una cuenta" })).toBeNull();
  });

  it("comes back once, on the return from signing in", () => {
    leaveToSignIn();
    const back = visit(FROM_SIGN_IN);
    expect(name()).toHaveValue("Sitio");
    expect(sessionStorage.length).toBe(0);
    expect(window.location.search).toBe("");
    back.unmount();
    visit(FROM_SIGN_IN);
    expect(name()).toBeNull();
  });

  it("is deleted when the form is opened in the normal way", () => {
    leaveToSignIn();
    visit(FORM);
    expect(name()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("expires after 15 minutes", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    leaveToSignIn();
    vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1);
    visit(FROM_SIGN_IN);
    expect(name()).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it("is deleted on sign out", async () => {
    leaveToSignIn();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => globalThis.Response.json({}))
    );
    const { result } = renderHook(() => realAuth.useAuth(), { wrapper: realAuth.AuthProvider });
    await act(() => result.current.logout());
    expect(sessionStorage.length).toBe(0);
  });
});

describe("when the browser storage does not work", () => {
  it.each(["not json", "null", '{"step":9}', '{"savedAt":"x","formData":[]}'])(
    "opens normally with %s in it",
    (content) => {
      leaveToSignIn();
      sessionStorage.setItem(sessionStorage.key(0)!, content);
      visit(FROM_SIGN_IN);
      expect(screen.getByPlaceholderText("Madrid")).toHaveValue("");
      expect(sessionStorage.length).toBe(0);
    }
  );

  async function sendsAnyway() {
    const fetch = vi.fn(async () => globalThis.Response.json({ success: true }, { status: 201 }));
    vi.stubGlobal("fetch", fetch);
    visit(FROM_SIGN_IN);
    typeDetails();
    fireEvent.click(signInLink());
    fireEvent.click(screen.getByRole("button", { name: "Enviar DEA" }));
    expect(await screen.findByText("¡Gracias por tu aporte!")).toBeInTheDocument();
  }

  it("opens and sends when access is denied", async () => {
    vi.spyOn(window, "sessionStorage", "get").mockImplementation(() => {
      throw new globalThis.DOMException("denied", "SecurityError");
    });
    await sendsAnyway();
  });

  it("opens and sends when it is full", async () => {
    vi.spyOn(Object.getPrototypeOf(sessionStorage), "setItem").mockImplementation(() => {
      throw new globalThis.DOMException("full", "QuotaExceededError");
    });
    await sendsAnyway();
  });
});

describe("destination after signing in", () => {
  it("is only the form, marked as a return", () => {
    expect(returnPath(`?volver=${FORM}`)).toBe(FROM_SIGN_IN);
    for (const other of ["//example.com", "https://example.com", "/\\example.com", "/admin", ""]) {
      expect(returnPath(`?volver=${other}`)).toBe("/");
      expect(keepReturnPath("/register", `?volver=${other}`)).toBe("/register");
    }
  });

  it.each([
    [LoginForm, "Regístrate aquí", "/register"],
    [RegisterForm, "Inicia sesión aquí", "/login"],
  ])("is kept between signing in and registering", (Form, text, page) => {
    window.history.replaceState({}, "", `/x?volver=${FORM}`);
    render(<Form />);
    expect(screen.getByRole("link", { name: text })).toHaveAttribute(
      "href",
      `${page}?volver=${FORM}`
    );
  });
});
