/**
 * Limits of the connection pool of one server instance. The database is shared and has no external
 * pooler, and every instance opens a pool of its own.
 */
export const POOL_LIMITS = {
  /**
   * node-postgres opens up to 10 by default. Three keep an interactive transaction from starving the
   * other requests of the instance, and let the database serve three times as many instances.
   */
  max: 3,
  /** Idle connections go back to the server soon, also before an instance is suspended. */
  idleTimeoutMillis: 5_000,
  /** Without it a request waits for a connection for ever. */
  connectionTimeoutMillis: 10_000,
};
