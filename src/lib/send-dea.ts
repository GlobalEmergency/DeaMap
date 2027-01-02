/**
 * Sending the public form: what to tell the person, in plain words, and the key
 * that lets the server recognise a retry.
 */

const UNCONFIRMED =
  "No hemos podido confirmar el envío: puede que haya llegado. " +
  "Revisa la conexión y pulsa «Enviar DEA» otra vez.";
const EARLIER = " Puede que el envío anterior sí llegara.";

/** `earlier`: a previous attempt got no answer, so it may have arrived */
function refusal(status: number, earlier: boolean): string {
  if (status === 409) {
    return (
      "Ya hay un DEA registrado muy parecido en ese sitio, así que no se ha creado otro. " +
      "Si es otro DEA del mismo edificio, indica la planta o su ubicación concreta en Detalles adicionales." +
      (earlier ? " Puede que sea el tuyo, del envío anterior." : "")
    );
  }
  if (status === 429) {
    return (
      "Has hecho demasiados envíos seguidos. Espera un rato y vuelve a intentarlo." +
      (earlier ? EARLIER : "")
    );
  }
  return earlier
    ? `Este intento no se ha aceptado: revisa los datos.${EARLIER}`
    : "No se ha podido enviar: revisa los datos e inténtalo de nuevo.";
}

export class SendError extends Error {
  constructor(
    message: string,
    /** No answer: it may have arrived all the same */
    readonly unconfirmed = false
  ) {
    super(message);
  }
}

/** `replay`: it had already arrived with an earlier attempt */
export async function sendDea(payload: object, earlier = false): Promise<{ replay: boolean }> {
  const response = await fetch("/api/aeds", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout?.(45_000),
  }).catch(() => null);

  if (!response || response.status >= 500) throw new SendError(UNCONFIRMED, true);
  if (!response.ok) throw new SendError(refusal(response.status, earlier));

  await response.json().catch(() => {
    throw new SendError(UNCONFIRMED, true);
  });
  // 201 when it is created now
  return { replay: response.status === 200 };
}

/**
 * Whether the browser is still signed in as `userId`. Throws if that cannot be
 * known, so that nothing is sent.
 */
export async function isSignedInAs(userId: string): Promise<boolean> {
  const response = await fetch("/api/auth/me", { signal: AbortSignal.timeout?.(30_000) });
  if (response.status >= 500) throw new Error("Session check failed");
  return response.ok && (await response.json()).user?.id === userId;
}

export interface Submission {
  /** Unknown after coming back from signing in: the server compares it anyway */
  content?: string;
  key?: string;
  /** Photos that every attempt with this key carried */
  photos: string[];
}

/** The same key while what is written does not change */
export function submissionAttempt(
  previous: Submission | null,
  content: string,
  photos: string[]
): Submission {
  if (previous && (previous.content ?? content) === content) {
    return { ...previous, content, photos: previous.photos.filter((url) => photos.includes(url)) };
  }
  // Not available without https or in old browsers: then retries are not recognised
  return { content, key: globalThis.crypto?.randomUUID?.(), photos };
}
