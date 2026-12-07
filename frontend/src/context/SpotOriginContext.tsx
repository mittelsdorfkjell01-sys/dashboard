import { createContext, useContext, type ReactNode } from "react";
import { getSpotCatalogVersion } from "../lib/api";
import { ADMIN_DEPLOY } from "../lib/target";
import { useSwr } from "../lib/swr";

/**
 * Whether the published catalogue currently holds **both** editorial and
 * community spots.
 *
 * The origin mark distinguishes authorship, not quality — and while every spot
 * is still ours it would sit on all of them and inform about nothing. So the
 * public surfaces ask this first and stay unmarked until the first community
 * spot is live; the flag comes from `/spots/version` (already a cheap, publicly
 * cached token endpoint), fetched once per session.
 */
/** Exported so a test (or a future surface that already knows the answer) can
 *  supply the flag without the fetch. */
export const SpotOriginContext = createContext(false);

export function SpotOriginProvider({ children }: { children: ReactNode }) {
  const { data } = useSpotCatalogVersion();
  return <SpotOriginContext.Provider value={Boolean(data?.origins_mixed)}>{children}</SpotOriginContext.Provider>;
}

export function useSpotCatalogVersion(watch = false) {
  return useSwr(ADMIN_DEPLOY ? null : "spots:version", getSpotCatalogVersion, {
    revalidateOnMount: "stale",
    maxAgeMs: 60_000,
    refreshIntervalMs: watch ? 60_000 : undefined,
    refreshOnReconnect: watch,
  });
}
/** True once the catalogue is mixed — i.e. once the origin mark means something. */
export function useSpotOriginsMixed(): boolean {
  return useContext(SpotOriginContext);
}
