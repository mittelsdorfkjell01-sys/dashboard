import { createContext, useContext, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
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
type SpotOriginContextValue = {
  originsMixed: boolean;
  setLandingOriginsMixed: (mixed: boolean) => void;
};

export const SpotOriginContext = createContext<SpotOriginContextValue>({
  originsMixed: false,
  setLandingOriginsMixed: () => undefined,
});

export function SpotOriginProvider({ children }: { children: ReactNode }) {
  const isLanding = useLocation().pathname === "/";
  const { data } = useSpotCatalogVersion(false, !isLanding);
  const [landingOriginsMixed, setLandingOriginsMixed] = useState(false);
  const value = {
    originsMixed: isLanding ? landingOriginsMixed : Boolean(data?.origins_mixed),
    setLandingOriginsMixed,
  };
  return <SpotOriginContext.Provider value={value}>{children}</SpotOriginContext.Provider>;
}

export function useSpotCatalogVersion(watch = false, enabled = true) {
  return useSwr(ADMIN_DEPLOY || !enabled ? null : "spots:version", getSpotCatalogVersion, {
    revalidateOnMount: "stale",
    maxAgeMs: 60_000,
    refreshIntervalMs: watch ? 60_000 : undefined,
    refreshOnReconnect: watch,
  });
}
/** True once the catalogue is mixed — i.e. once the origin mark means something. */
export function useSpotOriginsMixed(): boolean {
  return useContext(SpotOriginContext).originsMixed;
}

export function useSetLandingSpotOriginsMixed(): (mixed: boolean) => void {
  return useContext(SpotOriginContext).setLandingOriginsMixed;
}
