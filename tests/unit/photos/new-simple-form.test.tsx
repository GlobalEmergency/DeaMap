import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import NewSimpleDeaPage from "@/app/dea/new-simple/page";

const auth = vi.hoisted(() => ({
  user: null as object | null,
  loading: false,
  refreshUser: vi.fn(async () => undefined),
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => auth }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("react-hot-toast", () => ({ default: toast }));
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
  if (url === "/api/auth/me") return json({ user: { id: "u" } });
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
  const input = () => view.container.querySelector("input[type=file]") as HTMLInputElement | null;
  return Object.assign(input, { leave: view.unmount });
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
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Quitar foto 1" }));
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

/** An answer that arrives when the test says so */
function held() {
  let release!: (r: globalThis.Response) => void;
  const promise = new Promise<globalThis.Response>((r) => (release = r));
  return { promise, release };
}
type Api = (url: string, init?: globalThis.RequestInit) => Promise<globalThis.Response> | undefined;
function stubSlow(answer: Api) {
  const fetch = vi.fn(
    async (url: string, init?: globalThis.RequestInit) => answer(url, init) ?? allFine(url, init)
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
}
const sentAeds = (fetch: ReturnType<typeof stubSlow>) =>
  fetch.mock.calls
    .filter(([url]) => url === "/api/aeds")
    .map((c) => JSON.parse(c[1]!.body as string));
const leavingIsWarned = () => {
  const event = new globalThis.Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
};

describe("when sending fails", () => {
  it.each([
    ["the connection drops", () => Promise.reject(new TypeError("Failed to fetch")), /confirmar/],
    [
      "the answer is cut",
      () => Promise.resolve(new globalThis.Response("{", { status: 201 })),
      /confirmar/,
    ],
    ["the server fails", () => Promise.resolve(json({ message: "boom" }, 500)), /confirmar/],
    [
      "it is a duplicate",
      () => Promise.resolve(json({ message: "A matching AED" }, 409)),
      /ya hay un DEA/i,
    ],
    ["there are too many", () => Promise.resolve(json({}, 429)), /demasiados envíos/i],
    [
      "the data is refused",
      () => Promise.resolve(json({ message: "name is required" }, 400)),
      /revisa los datos/i,
    ],
  ])("says it in plain Spanish next to the button when %s", async (_, answer, text) => {
    stubSlow((url) => (url === "/api/aeds" ? answer() : undefined));
    openDetails();
    send();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(text);
    expect(alert).not.toHaveTextContent(/Failed|boom|matching|required|no se repetirá/);
    await waitFor(() => expect(alert).toHaveFocus());
    const button = screen.getByRole("button", { name: "Enviar DEA" });
    expect(alert.nextElementSibling).toContainElement(button);
  });

  it("retries with the same key and exactly the same content", async () => {
    let lost = true;
    const fetch = stubSlow((url) =>
      url === "/api/aeds" && lost ? Promise.reject(new TypeError("Failed to fetch")) : undefined
    );
    await add(openDetails()()!);
    send();
    await screen.findByRole("alert");
    lost = false;
    send();
    await done();
    const [first, again] = sentAeds(fetch);
    expect(first.submission_id).toBeTruthy();
    expect(again).toEqual(first);
  });

  it("takes another key when the data changes", async () => {
    const fetch = stubSlow((url) =>
      url === "/api/aeds" ? Promise.reject(new TypeError("Failed to fetch")) : undefined
    );
    openDetails();
    send();
    await screen.findByRole("alert");
    fireEvent.change(screen.getByPlaceholderText(/Farmacia López/), { target: { value: "Otro" } });
    send();
    await screen.findByRole("alert");
    const [first, changed] = sentAeds(fetch).map((p) => p.submission_id);
    expect(changed).toBeTruthy();
    expect(changed).not.toBe(first);
  });

  it("counts the photos itself when the server only confirms the retry", async () => {
    stubSlow((url) =>
      url === "/api/aeds" ? Promise.resolve(json({ success: true }, 200)) : undefined
    );
    await add(openDetails()()!);
    send();
    await done();
    expect(screen.getByText(/Las fotos que subiste/)).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("does not claim a photo that an earlier attempt did not carry", async () => {
    let lost = true;
    stubSlow((url) => {
      if (lost && url !== "/api/upload/presign")
        return Promise.reject(new TypeError("Failed to fetch"));
      if (url === "/api/aeds") return Promise.resolve(json({ success: true }, 200));
      return undefined;
    });
    await add(openDetails()()!);
    send();
    await screen.findByRole("alert");
    lost = false;
    send();
    await done();
    expect(screen.getByRole("status")).toHaveTextContent(
      "puede que 1 foto(s) no se hayan incluido"
    );
    expect(screen.queryByText(/Las fotos que subiste/)).not.toBeInTheDocument();
  });

  it("explains how to send another AED of the same building", async () => {
    stubSlow((url) => (url === "/api/aeds" ? Promise.resolve(json({}, 409)) : undefined));
    openDetails();
    send();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Si es otro DEA del mismo edificio, indica la planta o su ubicación concreta en Detalles adicionales"
    );
  });
});

describe("focus", () => {
  it("goes to the notice when the session has expired", async () => {
    stubApi((url, init) => (url === "/api/upload/presign" ? json({}, 401) : allFine(url, init)));
    await add(openDetails()()!);
    send();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveFocus());
  });

  it("goes to the final confirmation", async () => {
    stubApi();
    openDetails();
    send();
    await done();
    const dialog = screen.getByRole("dialog", { name: "¡Gracias por tu aporte!" });
    await waitFor(() => expect(dialog).toHaveFocus());
  });

  it.each([
    ["Tab", false],
    ["Shift+Tab", true],
  ])("stays in the final confirmation with %s", async (_, shiftKey) => {
    stubApi();
    openDetails();
    send();
    await done();
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(dialog).toHaveFocus());
    expect(fireEvent.keyDown(dialog, { key: "Tab", shiftKey })).toBe(false);
    expect(screen.getByRole("button", { name: "Volver al mapa" })).toHaveFocus();
  });
});

describe("the total wait with several photos", () => {
  const five = async (input: HTMLInputElement) => {
    let blob = 0;
    URL.createObjectURL = () => `blob:${++blob}`;
    fireEvent.change(input, { target: { files: Array(5).fill(photo) } });
    await screen.findByAltText("Foto 5");
  };
  const calls = (fetch: ReturnType<typeof stubSlow>, url: string) =>
    fetch.mock.calls.filter((c) => c[0] === url).length;

  it.each([
    ["the direct upload fails", "/put"],
    ["no permission for it can be had", "/api/upload/presign"],
  ])("tries the direct way once if %s", async (_, broken) => {
    const fetch = stubSlow((url) => {
      if (url === broken) return Promise.reject(new TypeError("Failed to fetch"));
      if (url === "/api/upload") return Promise.resolve(json({ url: "/por-servidor.jpg" }));
      return undefined;
    });
    await five(openDetails()()!);
    send();
    await done();
    expect(calls(fetch, "/api/upload/presign")).toBe(1);
    expect(calls(fetch, "/api/upload")).toBe(5);
    expect(sentAeds(fetch)[0].images).toHaveLength(5);
  });

  it("keeps using the direct way while it works", async () => {
    const fetch = stubSlow(() => undefined);
    await five(openDetails()()!);
    send();
    await done();
    expect(calls(fetch, "/put")).toBe(5);
  });

  it("can be cancelled while the photos go up", async () => {
    // Like the real fetch: it only ends if it is aborted
    const fetch = stubSlow((url, init) =>
      url === "/put"
        ? new Promise((_, reject) =>
            init!.signal!.addEventListener("abort", () => reject(new Error("aborted")))
          )
        : undefined
    );
    await five(openDetails()()!);
    send();
    await waitFor(() => expect(calls(fetch, "/put")).toBe(1));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar envío" }));

    expect(await screen.findByRole("button", { name: "Enviar DEA" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Cancelar envío" })).not.toBeInTheDocument();
    expect(toast.success).toHaveBeenLastCalledWith("Envío cancelado: el DEA no se ha enviado.");
    expect(calls(fetch, "/api/upload")).toBe(0);
    expect(sentAeds(fetch)).toEqual([]);
    expect(screen.getAllByAltText(/Foto \d/)).toHaveLength(5);
  });

  it("offers no cancelling once the AED is on its way", async () => {
    const post = held();
    stubSlow((url) => (url === "/api/aeds" ? post.promise : undefined));
    openDetails();
    send();
    expect(screen.queryByRole("button", { name: "Cancelar envío" })).not.toBeInTheDocument();
    await act(async () => post.release(json({ success: true }, 201)));
  });
});

describe("while it is being sent", () => {
  const two = async (input: HTMLInputElement) => {
    fireEvent.change(input, { target: { files: [photo, photo] } });
    await screen.findByAltText("Foto 2");
  };
  const slowPhoto = () => {
    const put = held();
    let n = 0;
    const fetch = stubSlow((url) => {
      if (url === "/api/upload/presign")
        return Promise.resolve(json({ uploadUrl: "/put", publicUrl: `/foto-${++n}.jpg` }));
      if (url === "/put" && n === 1) return put.promise;
      return undefined;
    });
    let blob = 0;
    URL.createObjectURL = () => `blob:${++blob}`;
    return { fetch, arrive: () => act(async () => put.release(json({}))) };
  };

  it("leaves out a photo removed in the meantime", async () => {
    const { fetch, arrive } = slowPhoto();
    await two(openDetails()()!);
    send();
    fireEvent.click(await screen.findByRole("button", { name: "Quitar foto 1" }));
    await arrive();
    await done();
    expect(sentAeds(fetch)[0].images).toEqual([
      { original_url: "/foto-2.jpg", type: "FRONT", order: 1 },
    ]);
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });

  it("blocks going back and adding photos, and warns before leaving the page", async () => {
    const { arrive } = slowPhoto();
    await two(openDetails()()!);
    expect(leavingIsWarned()).toBe(false);
    send();
    expect(screen.getByRole("button", { name: "Atrás" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Volver" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Añadir otra foto" })).toBeDisabled();
    expect(leavingIsWarned()).toBe(true);
    await arrive();
    await done();
    expect(leavingIsWarned()).toBe(false);
  });

  it("does not create the AED if the form is left while the photos go up, and says so", async () => {
    const { fetch, arrive } = slowPhoto();
    const form = openDetails();
    await two(form()!);
    send();
    form.leave();
    await arrive();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(toast.error.mock.calls[0][0]).toMatch(/no se ha enviado/);
    expect(sentAeds(fetch)).toEqual([]);
    expect(fetch.mock.calls.filter(([url]) => url === "/put")).toHaveLength(1);
  });

  it("says that it was sent if the form is left after that point", async () => {
    const post = held();
    stubSlow((url) => (url === "/api/aeds" ? post.promise : undefined));
    const form = openDetails();
    send();
    form.leave();
    await act(async () => post.release(json({ success: true }, 201)));
    await waitFor(() => expect(toast.success).toHaveBeenCalled());
  });
});

describe("after an attempt that may have arrived", () => {
  const MAYBE = /puede que (el DEA )?ya haya llegado/i;
  const NOT_SENT = /no se ha enviado|no se ha podido enviar|sin foto/i;
  const drop = () => Promise.reject(new TypeError("Failed to fetch"));

  /** First attempt: its answer is lost. Whatever comes next, `then` decides */
  async function lost(
    then: Api = () => undefined,
    first: () => Promise<globalThis.Response> = drop
  ) {
    let attempts = 0;
    const fetch = stubSlow((url, init) => {
      if (url === "/api/aeds" && ++attempts === 1) return first();
      return then(url, init);
    });
    const form = openDetails();
    send();
    await screen.findByRole("alert");
    return { fetch, form };
  }
  const hangingPut: Api = (url, init) =>
    url === "/put"
      ? new Promise((_, reject) =>
          init!.signal!.addEventListener("abort", () => reject(new Error("aborted")))
        )
      : undefined;
  const expired: Api = (url) =>
    url === "/api/upload/presign" ? Promise.resolve(json({}, 401)) : undefined;

  it.each([
    ["the connection drops", drop],
    ["the server fails", () => Promise.resolve(json({}, 503))],
    ["the answer is cut", () => Promise.resolve(new globalThis.Response("{", { status: 201 }))],
  ])("does not say it was not sent when the retry is cancelled: %s", async (_, first) => {
    const { form } = await lost(hangingPut, first);
    await add(form()!);
    send();
    fireEvent.click(await screen.findByRole("button", { name: "Cancelar envío" }));

    await screen.findByRole("button", { name: "Enviar DEA" });
    expect(toast.error).toHaveBeenLastCalledWith(
      "Has cancelado el reintento. No sabemos si el envío anterior llegó."
    );
  });

  it("does not say it was not sent if the retry is left behind", async () => {
    const put = held();
    const { form } = await lost((url) => (url === "/put" ? put.promise : undefined));
    await add(form()!);
    send();
    form.leave();
    await act(async () => put.release(json({})));

    await waitFor(() =>
      expect(toast.error).toHaveBeenLastCalledWith(expect.stringMatching(/No sabemos/))
    );
  });

  it.each([400, 409, 429])("does not deny the earlier one when the retry gets %s", async (code) => {
    let attempts = 0;
    stubSlow((url) => {
      if (url !== "/api/aeds") return undefined;
      return ++attempts === 1 ? drop() : Promise.resolve(json({}, code));
    });
    openDetails();
    send();
    await screen.findByRole("alert");
    send();
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/anterior/));
    expect(screen.getByRole("alert")).not.toHaveTextContent(NOT_SENT);
  });

  it("offers to sign in again when the session expired, without sending it bare", async () => {
    const { form } = await lost(expired);
    await add(form()!);
    send();

    const alert = await screen.findByText(MAYBE, { selector: "[role=alert] *, [role=alert]" });
    const notice = alert.closest("[role=alert]")!;
    expect(notice).toHaveTextContent("puede quedar repetido");
    expect(notice).not.toHaveTextContent(NOT_SENT);
    expect(screen.getByRole("link", { name: "Iniciar sesión y reintentar" })).toHaveAttribute(
      "href",
      "/login?volver=/dea/new-simple"
    );
    await waitFor(() => expect(notice).toHaveFocus());
  });

  it("warns that it may be repeated once nobody is signed in any more", async () => {
    const { form } = await lost(expired);
    await add(form()!);
    auth.refreshUser.mockImplementationOnce(async () => void (auth.user = null));
    send();

    await screen.findByText(/puede quedar repetido/);
    expect(screen.queryByText(/todavía no se ha enviado/)).not.toBeInTheDocument();
  });

  it("keeps the key through signing in again with the same account", async () => {
    const { fetch, form } = await lost(expired);
    await add(form()!);
    send();
    fireEvent.click(await screen.findByRole("link", { name: "Iniciar sesión y reintentar" }));
    form.leave();

    window.history.replaceState(null, "", "/dea/new-simple?retomar=1");
    const again = stubSlow((url) =>
      url === "/api/aeds" ? Promise.resolve(json({ success: true }, 200)) : undefined
    );
    render(<NewSimpleDeaPage />);
    expect(screen.queryByText(/puede quedar repetido/)).not.toBeInTheDocument();
    send();
    await done();

    expect(sentAeds(again)[0].submission_id).toBe(sentAeds(fetch)[0].submission_id);
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps saying so to another account that comes back with the draft", async () => {
    const { form } = await lost(expired);
    await add(form()!);
    send();
    fireEvent.click(await screen.findByRole("link", { name: "Iniciar sesión y reintentar" }));
    form.leave();

    window.history.replaceState(null, "", "/dea/new-simple?retomar=1");
    auth.user = { id: "somebody-else" };
    render(<NewSimpleDeaPage />);
    expect(await screen.findByText(/puede quedar repetido/)).toBeInTheDocument();
  });

  it("keeps no photo address in the draft", async () => {
    let attempts = 0;
    stubSlow((url, init) => {
      if (url === "/api/aeds" && ++attempts === 1) return drop();
      return attempts ? expired(url, init) : undefined;
    });
    let blob = 0;
    URL.createObjectURL = () => `blob:${++blob}`;
    const input = openDetails();
    await add(input()!);
    send();
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Quitar foto 1" }));
    await add(input()!);
    send();
    const link = await screen.findByRole("link", { name: "Iniciar sesión y reintentar" });
    expect(link.closest("[role=alert]")).toHaveTextContent("elegir las fotos de nuevo");
    fireEvent.click(link);

    const kept = sessionStorage.getItem("dea-new-simple-draft")!;
    expect(kept).not.toMatch(/\/foto|blob:/);
    expect(Object.keys(JSON.parse(kept).unconfirmed).sort()).toEqual(["by", "key"]);
  });

  describe("with every photo already uploaded", () => {
    async function retry(me: () => Promise<globalThis.Response>) {
      let attempts = 0;
      const fetch = stubSlow((url) => {
        if (url === "/api/aeds" && ++attempts === 1) return drop();
        return url === "/api/auth/me" ? me() : undefined;
      });
      await add(openDetails()()!);
      send();
      await screen.findByRole("alert");
      send();
      await screen.findByRole("button", { name: "Enviar DEA" });
      return fetch;
    }

    it.each([
      ["the session has expired", () => Promise.resolve(json({}, 401))],
      ["somebody else is signed in", () => Promise.resolve(json({ user: { id: "x" } }))],
    ])("does not send again until the person decides: %s", async (_, me) => {
      auth.refreshUser.mockImplementationOnce(async () => void (auth.user = null));
      const fetch = await retry(me);

      expect(await screen.findByText(/puede quedar repetido/)).toBeInTheDocument();
      expect(sentAeds(fetch)).toHaveLength(1);
      send();
      await done();
      expect(sentAeds(fetch)).toHaveLength(2);
    });

    it.each([
      ["the network fails", drop],
      ["the server fails", () => Promise.resolve(json({}, 500))],
    ])("does not send if the session cannot be checked: %s", async (_, me) => {
      const fetch = await retry(me);

      expect(await screen.findByRole("alert")).toHaveTextContent(/envío anterior/);
      expect(screen.queryByText(/sesión ha caducado/)).not.toBeInTheDocument();
      expect(sentAeds(fetch)).toHaveLength(1);
    });
  });

  it("forgets it once a submission is confirmed", async () => {
    const { form } = await lost();
    send();
    await done();
    form.leave();
    openDetails();
    expect(screen.queryByText(MAYBE)).not.toBeInTheDocument();
  });
});

describe("a photo that could not be prepared", () => {
  it("is mentioned again once the AED has been sent", async () => {
    stubBrowser("fails");
    stubApi();
    fireEvent.change(openDetails()()!, { target: { files: [photo] } });
    await screen.findByText(/no se ha podido preparar/);
    send();
    await done();
    expect(screen.getByRole("status")).toHaveTextContent("se ha enviado sin 1 foto");
  });
});
