import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { useRecommendations } from "../hooks";

const mocks = vi.hoisted(() => ({
  auth: vi.fn(),
  swr: vi.fn((_key: string | null, _fetcher: unknown, _persistent: unknown) => ({ data: null })),
}));

vi.mock("../../context/AuthContext", () => ({ useOptionalAuth: mocks.auth }));
vi.mock("../swr", async (importOriginal) => ({
  ...await importOriginal<typeof import("../swr")>(),
  usePersistentSwr: mocks.swr,
}));

function Probe({ publicRanking = false }: { publicRanking?: boolean }) {
  useRecommendations({ surface: "now", personalized: publicRanking ? false : undefined });
  return null;
}

function readCacheArgs(auth: unknown, publicRanking = false) {
  mocks.auth.mockReturnValue(auth);
  renderToString(createElement(Probe, { publicRanking }));
  return mocks.swr.mock.lastCall!;
}

describe("recommendation cache audience", () => {
  it("waits for session resolution and isolates account and anonymous results", () => {
    expect(readCacheArgs({ ready: false, user: null })[0]).toBeNull();
    const [alice, , persistent] = readCacheArgs({ ready: true, user: { id: "alice" } });
    const [bob] = readCacheArgs({ ready: true, user: { id: "bob" } });
    const [anonymous] = readCacheArgs({ ready: true, user: null });
    expect(new Set([alice, bob, anonymous]).size).toBe(3);
    expect(persistent).toBeNull();
  });

  it("keeps explicitly public rankings shared and persistent", () => {
    const [unresolved, , persistent] = readCacheArgs({ ready: false, user: null }, true);
    const [signedIn] = readCacheArgs({ ready: true, user: { id: "alice" } }, true);
    expect(unresolved).toBe(signedIn);
    expect(persistent).toMatchObject({ storageKey: expect.stringContaining("swd.public-recommendations.v1:") });
  });
});
