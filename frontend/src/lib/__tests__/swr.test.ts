import { describe, it, expect, beforeEach } from "vitest";
import { revalidate, peek, __resetCache, hydratePersistent, mutate, refreshDelay, shouldRefreshWeather, subscribeToKey } from "../swr";

beforeEach(() => __resetCache());

describe("swr cache", () => {
  it("stores data on success", async () => {
    await revalidate("k", async () => 42);
    expect(peek<number>("k")?.data).toBe(42);
    expect(peek("k")?.error).toBeUndefined();
  });

  it("surfaces an error when there is nothing cached", async () => {
    await revalidate("k", async () => {
      throw new Error("boom");
    });
    expect(peek("k")?.data).toBeUndefined();
    expect(peek("k")?.error).toBeTruthy();
  });

  it("keeps stale data when a later refresh fails (stale-while-revalidate)", async () => {
    await revalidate("k", async () => 1);
    await revalidate("k", async () => {
      throw new Error("x");
    });
    expect(peek<number>("k")?.data).toBe(1); // stale data kept
    expect(peek("k")?.error).toBeTruthy(); // error is separate from retained data
  });

  it("dedupes concurrent requests for the same key", async () => {
    let calls = 0;
    const fetcher = () =>
      new Promise<number>((resolve) => {
        calls += 1;
        setTimeout(() => resolve(calls), 10);
      });
    const p1 = revalidate("k", fetcher);
    const p2 = revalidate("k", fetcher);
    expect(p1).toBe(p2); // joined the same in-flight request
    await p1;
    expect(calls).toBe(1);
  });

  it("refetches after the previous request settled", async () => {
    let calls = 0;
    const fetcher = async () => ++calls;
    await revalidate("k", fetcher);
    await revalidate("k", fetcher);
    expect(calls).toBe(2);
    expect(peek<number>("k")?.data).toBe(2);
  });

  it("never evicts an actively subscribed entry", async () => {
    let notifications = 0;
    const unsubscribe = subscribeToKey("active", () => { notifications += 1; });
    await revalidate("active", async () => 1);
    notifications = 0;

    for (let index = 0; index < 200; index += 1) {
      await revalidate(`other:${index}`, async () => index);
    }

    expect(peek<number>("active")?.data).toBe(1);
    mutate<number>("active", (current) => (current ?? 0) + 1);
    expect(notifications).toBe(1);
    expect(peek<number>("active")?.data).toBe(2);
    unsubscribe();
  });
});

describe("weather refresh policy", () => {
  it("pauses hidden tabs and adds bounded positive jitter", () => {
    expect(shouldRefreshWeather("hidden")).toBe(false);
    expect(shouldRefreshWeather("visible")).toBe(true);
    expect(refreshDelay(300_000, 0.15, () => 0)).toBe(300_000);
    expect(refreshDelay(300_000, 0.15, () => 1)).toBe(345_000);
  });
});

describe("persistent SWR hydration", () => {
  it("restores a valid public snapshot before the network responds", () => {
    const storage = {
      getItem: () => JSON.stringify({ version: 1, savedAt: 1_000, data: [1, 2, 3] }),
      removeItem: () => undefined,
    };
    expect(hydratePersistent<number[]>("spots", { storageKey: "x", maxAgeMs: 500 }, storage, 1_400)).toBe(true);
    expect(peek<number[]>("spots")?.data).toEqual([1, 2, 3]);
    expect(peek<number[]>("spots")?.ts).toBe(1_000);
  });

  it("rejects and removes an expired snapshot", () => {
    let removed = false;
    const storage = {
      getItem: () => JSON.stringify({ version: 1, savedAt: 1_000, data: [1] }),
      removeItem: () => { removed = true; },
    };
    expect(hydratePersistent("spots", { storageKey: "x", maxAgeMs: 500 }, storage, 1_501)).toBe(false);
    expect(removed).toBe(true);
    expect(peek("spots")).toBeUndefined();
  });
});
