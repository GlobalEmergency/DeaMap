import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NewSimpleDeaPage from "@/app/dea/new-simple/page";

const auth = vi.hoisted(() => ({
  user: null as object | null,
  loading: false,
  refreshUser: vi.fn(async () => undefined),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/hooks/useAnalytics", () => ({
  useAnalytics: () => new Proxy({}, { get: () => () => undefined }),
}));

/** What the browser does when asked to decode and re-encode a photo */
function stubBrowser(decode: "ok" | "fails" | "never", encodedSize = 10) {
  vi.stubGlobal(
    "Image",
    class {
      width = 100;
      height = 100;
      onload?: () => void;
      onerror?: () => void;
      set src(_: string) {
        if (decode === "ok") globalThis.queueMicrotask(() => this.onload?.());
        if (decode === "fails") globalThis.queueMicrotask(() => this.onerror?.());
      }
    }
  );
  HTMLCanvasElement.prototype.getContext = (() => ({
    fillRect: () => undefined,
    drawImage: () => undefined,
  })) as unknown as HTMLCanvasElement["getContext"];
  HTMLCanvasElement.prototype.toBlob = (done) =>
    done(new Blob(["r".repeat(encodedSize)], { type: "image/jpeg" }));
  URL.createObjectURL = () => "blob:foto";
  URL.revokeObjectURL = () => undefined;
}

type Answer = (url: string, init?: globalThis.RequestInit) => globalThis.Response;
const json = (body: unknown, status = 200) => globalThis.Response.json(body, { status });
const allFine: Answer = (url) => {
  if (url === "/api/upload/presign") return json({ uploadUrl: "/put", publicUrl: "/foto.jpg" });
  return json({ success: true }, url === "/api/aeds" ? 201 : 200);
};
function stubApi(answer: Answer = allFine) {
  const fetch = vi.fn(async (url: string, init?: globalThis.RequestInit) => answer(url, init));
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function openDetails() {
  const view = render(<NewSimpleDeaPage />);
  fireEvent.change(screen.getByPlaceholderText("Ej: Calle Mayor"), { target: { value: "Calle" } });
  fireEvent.change(screen.getByPlaceholderText("Madrid"), { target: { value: "Pueblo" } });
  fireEvent.click(screen.getByRole("button", { name: /Continuar/ }));
  fireEvent.change(screen.getByPlaceholderText(/Farmacia López/), { target: { value: "Sitio" } });
  return () => view.container.querySelector("input[type=file]") as HTMLInputElement | null;
}

const photo = new File(["x".repeat(5)], "foto.jpg", { type: "image/jpeg" });
const add = async (input: HTMLInputElement) => {
  fireEvent.change(input, { target: { files: [photo] } });
  await screen.findByAltText("Foto 1");
};
const send = () => fireEvent.click(screen.getByRole("button", { name: "Enviar DEA" }));
const done = () => screen.findByText("¡Gracias por tu aporte!");

beforeEach(() => {
  auth.user = { id: "u" };
  sessionStorage.clear();
  stubBrowser("ok");
});
afterEach(() => vi.unstubAllGlobals());

describe("without a session", () => {
  it("offers to sign in instead of adding photos, and sends the AED", async () => {
    auth.user = null;
    const fetch = stubApi();
    const input = openDetails();

    expect(input()).toBeNull();
    expect(screen.getByRole("link", { name: "Iniciar sesión" })).toHaveAttribute(
      "href",
      "/login?volver=/dea/new-simple"
    );
    expect(screen.getByText(/enviar el DEA sin foto/)).toBeInTheDocument();

    send();
    await done();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/api/aeds"]);
    expect(screen.queryByText(/Las fotos que subiste/)).not.toBeInTheDocument();
  });
});

describe("with a session", () => {
  it("uploads a re-encoded copy, even if it is bigger than the original", async () => {
    stubBrowser("ok", 500);
    const fetch = stubApi();
    await add(openDetails()()!);
    send();
    await done();
    const put = fetch.mock.calls.find((c) => c[0] === "/put")!;
    expect((put[1]!.body as File).size).toBe(500);
    expect(screen.getByText(/Las fotos que subiste/)).toBeInTheDocument();
  });

  it("refuses a photo it cannot re-encode, with a warning", async () => {
    stubBrowser("fails");
    const fetch = stubApi();
    fireEvent.change(openDetails()()!, { target: { files: [photo] } });
    expect(await screen.findByText(/no se ha podido preparar/)).toBeInTheDocument();
    expect(screen.queryByAltText("Foto 1")).not.toBeInTheDocument();
    send();
    await done();
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/api/aeds"]);
  });

  it("waits for the photos to be ready", () => {
    stubBrowser("never");
    fireEvent.change(openDetails()()!, { target: { files: [photo] } });
    expect(screen.getByRole("button", { name: /Preparando fotos/ })).toBeDisabled();
  });

  it("does not thank for a photo that was not stored, and says so", async () => {
    stubApi((url, init) => (url === "/put" ? json({}, 500) : allFine(url, init)));
    await add(openDetails()()!);
    send();
    await done();
    expect(screen.getByRole("status")).toHaveTextContent("1 de 1 foto(s) no se han podido subir");
    expect(screen.queryByText(/Las fotos que subiste/)).not.toBeInTheDocument();
  });

  it("forgets the previous failure when sending again without the photo", async () => {
    let attempts = 0;
    stubApi((url, init) => {
      if (url === "/put") return json({}, 500);
      if (url === "/api/aeds" && ++attempts === 1) return json({ message: "Fallo" }, 500);
      return allFine(url, init);
    });
    await add(openDetails()()!);
    send();
    await screen.findByText("Fallo");
    fireEvent.click(screen.getByAltText("Foto 1").parentElement!.querySelector("button")!);
    send();
    await done();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("stops and explains it when the session has expired", async () => {
    const fetch = stubApi((url, init) =>
      url.startsWith("/api/upload") ? json({}, 401) : allFine(url, init)
    );
    await add(openDetails()()!);
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent("Tu sesión ha caducado");
    await waitFor(() => expect(auth.refreshUser).toHaveBeenCalled());
    expect(fetch.mock.calls.map((c) => c[0])).toEqual(["/api/upload/presign"]);
  });
});

describe("when the storage does not accept the direct upload", () => {
  beforeEach(() => {
    auth.user = { id: "1" };
    stubBrowser("ok");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    auth.user = null;
  });

  it.each([
    ["the browser blocks it", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["it answers with an error", () => Promise.resolve(json({}, 403))],
  ])("sends the photo through the server if %s", async (_, direct) => {
    const api = vi.fn(async (url: string, init?: globalThis.RequestInit) => {
      if (url === "/put") return direct();
      if (url === "/api/upload") return json({ url: "/por-servidor.jpg" });
      return allFine(url, init);
    });
    vi.stubGlobal("fetch", api);
    const input = openDetails();
    await add(input()!);
    send();
    await done();
    const sent = api.mock.calls.find(([url]) => url === "/api/aeds")?.[1]?.body as string;
    expect(sent).toContain("/por-servidor.jpg");
    expect(api.mock.calls.filter(([url]) => url === "/api/aeds")).toHaveLength(1);
  });
});
