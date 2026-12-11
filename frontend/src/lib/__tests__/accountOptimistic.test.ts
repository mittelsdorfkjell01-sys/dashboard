import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../events", () => ({ trackEvent: vi.fn() }));

import { isFavorite, isVisited, markVisited, removeFavorite, toggleFavorite, unmarkVisited } from "../account";

// Node test environment: the account cache notifies listeners via window events.
beforeEach(() => {
  vi.stubGlobal("window", { dispatchEvent: vi.fn(), location: { pathname: "/" } });
  vi.stubGlobal("document", { cookie: "swd_csrf=token" });
});
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A fetch that stays open until the test settles it, so the cache can be
 *  inspected while the request is in flight. */
function pendingFetch() {
  let settle!: (response: Response) => void;
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { settle = resolve; })));
  return (response: Response) => settle(response);
}

const spot = { id: "spot-1", name: "Tarifa", region: "Andalusien", sports: ["kitesurf"] };

describe("optimistic favourites", () => {
  it("marks the spot as saved before the server answers", async () => {
    const settle = pendingFetch();
    const done = toggleFavorite(spot);
    expect(isFavorite(spot.id)).toBe(true);
    settle(new Response(null, { status: 204 }));
    await expect(done).resolves.toBe(true);
    expect(isFavorite(spot.id)).toBe(true);
    await removeFavoriteQuietly(spot.id);
  });

  it("takes the save back when the server refuses", async () => {
    const settle = pendingFetch();
    const done = toggleFavorite(spot);
    expect(isFavorite(spot.id)).toBe(true);
    settle(json({ detail: "nope" }, 400));
    await expect(done).rejects.toBeTruthy();
    expect(isFavorite(spot.id)).toBe(false);
  });

  it("puts a removed favourite back when the delete is refused", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await toggleFavorite(spot);

    const settle = pendingFetch();
    const done = removeFavorite(spot.id);
    expect(isFavorite(spot.id)).toBe(false);
    settle(json({ detail: "nope" }, 400));
    await expect(done).rejects.toBeTruthy();
    expect(isFavorite(spot.id)).toBe(true);
    await removeFavoriteQuietly(spot.id);
  });
});

describe("optimistic visits", () => {
  it("checks in before the server answers and keeps the server's row", async () => {
    const settle = pendingFetch();
    const done = markVisited("spot-2");
    expect(isVisited("spot-2")).toBe(true);
    settle(json({ id: "v1", spotId: "spot-2", name: "Fehmarn", visitedAt: "2026-12-07", outcome: null, notes: null }));
    await expect(done).resolves.toMatchObject({ id: "v1" });
    expect(isVisited("spot-2")).toBe(true);

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
    await unmarkVisited("spot-2");
  });

  it("takes the check-in back when the server refuses", async () => {
    const settle = pendingFetch();
    const done = markVisited("spot-3");
    expect(isVisited("spot-3")).toBe(true);
    settle(json({ detail: "nope" }, 400));
    await expect(done).rejects.toBeTruthy();
    expect(isVisited("spot-3")).toBe(false);
  });
});

async function removeFavoriteQuietly(id: string) {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  await removeFavorite(id);
}
