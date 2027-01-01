/**
 * Retry for reads that find the database without free connections. Never use it around writes.
 */

/** PostgreSQL "too_many_connections". */
const TOO_MANY_CONNECTIONS = "53300";
const ATTEMPTS = 3;
const PAUSE_MS = 100;

interface DatabaseError {
  code?: unknown;
  meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } };
}

/** Model queries report P2037; raw queries keep the code of PostgreSQL inside the adapter error. */
export function isOutOfConnections(error: unknown): boolean {
  const { code, meta } = (error ?? {}) as DatabaseError;
  return (
    code === "P2037" ||
    code === TOO_MANY_CONNECTIONS ||
    meta?.driverAdapterError?.cause?.originalCode === TOO_MANY_CONNECTIONS
  );
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** At most three attempts; the random part keeps instances from coming back at the same time. */
export async function readWithRetry<T>(
  read: () => PromiseLike<T>,
  { pause = sleep }: { pause?: (ms: number) => Promise<void> } = {}
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      if (attempt >= ATTEMPTS || !isOutOfConnections(error)) throw error;
      await pause(attempt * PAUSE_MS * (1 + Math.random()));
    }
  }
}
