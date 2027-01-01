// @vitest-environment node
/**
 * Limits of the connection pool against a real database.
 *
 * Needs a disposable database on localhost:
 *   POOL_TEST_DATABASE_URL=postgresql://<superuser>@127.0.0.1/... npx vitest run tests/integration/db
 * Skipped otherwise. It creates a role in that database.
 */
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DB_URL = process.env.POOL_TEST_DATABASE_URL;
if (DB_URL && !["127.0.0.1", "localhost"].includes(new URL(DB_URL).hostname)) {
  throw new Error("POOL_TEST_DATABASE_URL must point to a local disposable database");
}

describe.skipIf(!DB_URL)("connection pool", () => {
  let admin: pg.Client;
  let prisma: (typeof import("@/lib/db"))["prisma"];

  const open = async () =>
    (await admin.query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE usename = 'reserva'"))
      .rows[0].n as number;
  const busy = (seconds: number, queries: number) =>
    Promise.all(
      Array.from({ length: queries }, () =>
        prisma.$queryRawUnsafe(`SELECT pg_sleep(${seconds})::text`)
      )
    );
  const limit = (connections: number) =>
    admin.query(`ALTER ROLE reserva CONNECTION LIMIT ${connections}`);

  beforeAll(async () => {
    admin = new pg.Client({ connectionString: DB_URL });
    await admin.connect();
    await admin.query("CREATE ROLE reserva LOGIN PASSWORD 'x'");
    await admin.query("GRANT SELECT ON ALL TABLES IN SCHEMA public TO reserva");
    const url = new URL(DB_URL!);
    url.username = "reserva";
    url.password = "x";
    process.env.DATABASE_URL = url.toString();
    ({ prisma } = await import("@/lib/db"));
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await admin.end();
  });

  it("shouldRecogniseARealRefusalOfRawAndModelQueries", async () => {
    const { isOutOfConnections } = await import("@/lib/db-retry");
    await limit(0);

    const errors = await Promise.all([
      prisma.$queryRaw`SELECT 1`.then(
        () => null,
        (error: unknown) => error
      ),
      prisma.aed.count().then(
        () => null,
        (error: unknown) => error
      ),
    ]);

    expect(errors.map(isOutOfConnections)).toEqual([true, true]);
    await limit(-1);
  });

  it("shouldReadAgainOnceAConnectionIsFree", async () => {
    const { readWithRetry } = await import("@/lib/db-retry");
    await limit(0);
    let attempts = 0;

    const rows = await readWithRetry(async () => {
      if (++attempts === 2) await limit(-1);
      return prisma.$queryRaw<{ n: number }[]>`SELECT 1::int AS n`;
    });

    expect(rows).toEqual([{ n: 1 }]);
    expect(attempts).toBe(2);
  });

  it("shouldNeverOpenMoreThanThreeConnections", async () => {
    let most = 0;
    const watch = setInterval(async () => (most = Math.max(most, await open())), 25);

    await busy(0.3, 12);
    clearInterval(watch);

    expect(most).toBe(3);
  });

  it("shouldLetATransactionWaitLongerThanTheDefaultForAConnection", async () => {
    const holding = busy(3, 3);

    await expect(prisma.$transaction(async (tx) => tx.aed.count())).resolves.toBeTypeOf("number");
    await holding;
  }, 20_000);

  it("shouldRunSeveralTransactionsAndParallelReadsWithoutBlocking", async () => {
    const work = Array.from({ length: 8 }, () =>
      prisma.$transaction(async (tx) => {
        await Promise.all([tx.aed.count(), tx.aed.count()]);
        return tx.aed.count();
      })
    );

    await expect(Promise.all([...work, busy(0.1, 8)])).resolves.toHaveLength(9);
  }, 20_000);

  it("shouldCloseIdleConnectionsSoon", async () => {
    await busy(0.1, 3);
    await new Promise((resolve) => setTimeout(resolve, 6_500));

    expect(await open()).toBe(0);
  }, 20_000);

  it("shouldFailWithATimeoutInsteadOfWaitingForever", async () => {
    const holding = busy(12, 3);

    await expect(prisma.$queryRaw`SELECT 1`).rejects.toThrow(/timeout/i);
    await holding;
  }, 30_000);
});
