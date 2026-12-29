/**
 * One way to fetch a map tile, for every source that has no own rule (option 3
 * of the map maturity plan, 2026-12-28): terrain response, wind and wave
 * field tiles, seafloor relief and sea mask, 3D houses. Esri imagery keeps its
 * own variant (lib/imageryProtocol.ts, #202), with the same delays.
 *
 * - 200: the response.
 * - 404 / 204: `null`, the tile does not exist; callers may remember that.
 * - Network failure, 5xx, 429: tried again after 300 ms and 900 ms, then a
 *   `TileFetchError`, which callers must NOT remember, so the next look asks
 *   again and no hole stays for good.
 * - An aborted signal (the view moved on) stops at once, also while waiting.
 */
export const TILE_RETRY_DELAYS_MS = [300, 900] as const;

export class TileFetchError extends Error {
  constructor(readonly url: string, readonly status: number) {
    super(`tile ${status || "network"} ${url}`);
  }
}

const MISSING = new Set([204, 404]);

export function waitFor(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(signal.reason); return; }
    const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
    const stop = () => { clearTimeout(timer); reject(signal?.reason); };
    signal?.addEventListener("abort", stop, { once: true });
  });
}

export async function fetchTile(
  url: string,
  { signal, delays = TILE_RETRY_DELAYS_MS, fetcher = fetch }: { signal?: AbortSignal; delays?: readonly number[]; fetcher?: typeof fetch } = {},
): Promise<Response | null> {
  let status = 0;
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    if (attempt > 0) await waitFor(delays[attempt - 1], signal);
    try {
      const response = await fetcher(url, { signal });
      if (response.ok && response.status !== 204) return response;
      if (MISSING.has(response.status)) return null;
      status = response.status;
      if (status < 500 && status !== 429) break; // 400, 403: asking again changes nothing
    } catch (error) {
      if (signal?.aborted) throw error;
      status = 0;
    }
  }
  throw new TileFetchError(url, status);
}
