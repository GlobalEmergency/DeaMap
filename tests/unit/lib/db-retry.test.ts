import { describe, expect, it, vi } from "vitest";

import { isOutOfConnections, readWithRetry } from "@/lib/db-retry";

const meta = (originalCode: string) => ({ driverAdapterError: { cause: { originalCode } } });
const modelError = { code: "P2037", meta: meta("53300") };
const rawError = { code: "P2010", meta: meta("53300") };
const cancelled = { code: "P2010", meta: meta("57014") };

const pause = () => vi.fn<(ms: number) => Promise<void>>().mockResolvedValue(undefined);

describe("reads that meet a database without free connections", () => {
  it("shouldRecogniseTheErrorOfModelAndRawQueries", () => {
    expect(isOutOfConnections(modelError)).toBe(true);
    expect(isOutOfConnections(rawError)).toBe(true);
    expect(isOutOfConnections({ code: "53300" })).toBe(true);
    expect(isOutOfConnections(cancelled)).toBe(false);
    expect(isOutOfConnections(new Error("boom"))).toBe(false);
    expect(isOutOfConnections(null)).toBe(false);
  });

  it("shouldTryAgainAfterASmallRandomPause", async () => {
    const read = vi.fn().mockRejectedValueOnce(rawError).mockResolvedValue("rows");
    const wait = pause();

    await expect(readWithRetry(read, { pause: wait })).resolves.toBe("rows");

    expect(read).toHaveBeenCalledTimes(2);
    expect(wait.mock.calls[0][0]).toBeGreaterThanOrEqual(100);
    expect(wait.mock.calls[0][0]).toBeLessThanOrEqual(200);
  });

  it("shouldGiveUpAfterThreeAttemptsWithTheLastError", async () => {
    const read = vi.fn().mockRejectedValue(modelError);
    const wait = pause();

    await expect(readWithRetry(read, { pause: wait })).rejects.toBe(modelError);

    expect(read).toHaveBeenCalledTimes(3);
    const waited = wait.mock.calls.reduce((sum, [ms]) => sum + ms, 0);
    expect(waited).toBeLessThanOrEqual(600);
  });

  it("shouldNotRepeatAReadThatFailedForAnotherReason", async () => {
    const read = vi.fn().mockRejectedValue(cancelled);

    await expect(readWithRetry(read, { pause: pause() })).rejects.toBe(cancelled);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
