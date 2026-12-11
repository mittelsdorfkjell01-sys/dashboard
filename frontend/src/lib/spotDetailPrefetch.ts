import * as api from "./api";
import { peek, revalidate } from "./swr";

const SPOT_DETAIL_FRESH_MS = 60_000;

let spotDetailModule: Promise<typeof import("../pages/SpotDetail")> | undefined;

/** Reuse the route chunk promise for both hover preloading and React.lazy. */
export function loadSpotDetailPage() {
  return (spotDetailModule ??= import("../pages/SpotDetail").catch((error: unknown) => {
    spotDetailModule = undefined;
    throw error;
  }));
}

/** Warm the public Info record when a visitor shows intent to open a spot. */
export function prefetchSpotDetail(spotSlug?: string) {
  if (!spotSlug) return;
  void loadSpotDetailPage().catch(() => undefined);

  const key = `spot:${spotSlug}`;
  const cached = peek(key);
  if (
    cached?.inflight ||
    (cached?.data !== undefined && cached.ts !== undefined && Date.now() - cached.ts < SPOT_DETAIL_FRESH_MS)
  ) return;

  void revalidate(key, () => api.getSpot(spotSlug));
}
