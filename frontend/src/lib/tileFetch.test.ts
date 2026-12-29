import { describe, expect, it, vi } from "vitest";
import { fetchTile, TileFetchError } from "./tileFetch";

const answer = (status: number) => new Response(status === 204 ? null : "x", { status });
const NO_WAIT = [0, 0];

describe("fetchTile", () => {
  it("returns the tile, and null for one that does not exist", async () => {
    expect((await fetchTile("a", { fetcher: async () => answer(200), delays: NO_WAIT }))?.status).toBe(200);
    expect(await fetchTile("a", { fetcher: async () => answer(404), delays: NO_WAIT })).toBeNull();
  });

  it("asks again after a dropped connection or a 5xx, then gives up without a lasting answer", async () => {
    const flaky = vi.fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(answer(503))
      .mockResolvedValueOnce(answer(200));
    expect((await fetchTile("a", { fetcher: flaky, delays: NO_WAIT }))?.status).toBe(200);
    expect(flaky).toHaveBeenCalledTimes(3);
    const down = vi.fn<typeof fetch>().mockResolvedValue(answer(502));
    await expect(fetchTile("a", { fetcher: down, delays: NO_WAIT })).rejects.toBeInstanceOf(TileFetchError);
    expect(down).toHaveBeenCalledTimes(3);
  });

  it("does not ask again for a 403, and stops at once when the view moved on", async () => {
    const forbidden = vi.fn<typeof fetch>().mockResolvedValue(answer(403));
    await expect(fetchTile("a", { fetcher: forbidden, delays: NO_WAIT })).rejects.toBeInstanceOf(TileFetchError);
    expect(forbidden).toHaveBeenCalledTimes(1);
    const controller = new AbortController();
    const failing = vi.fn<typeof fetch>().mockRejectedValue(new TypeError("Failed to fetch"));
    const pending = fetchTile("a", { fetcher: failing, signal: controller.signal, delays: [10_000, 10_000] });
    controller.abort();
    await expect(pending).rejects.toBeDefined();
    expect(failing).toHaveBeenCalledTimes(1);
  });
});
