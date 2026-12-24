import { useEffect, useState, type ComponentProps } from "react";

type Panel = typeof import("./SearchPanel").default;

let loaded: Panel | null = null;
let pending: Promise<Panel> | null = null;

/** Fetch the search panel's chunk once; every entry point shares it. */
export function preloadSearchPanel(): Promise<Panel> {
  pending ??= import("./SearchPanel").then(
    (module) => (loaded = module.default),
    (error: unknown) => {
      // A failed chunk request may be retried on the next open.
      pending = null;
      throw error;
    },
  );
  return pending;
}

/**
 * The search panel without a Suspense boundary. `React.lazy` suspends on its
 * first render even when the chunk is already in memory, and React holds a
 * suspended boundary's reveal back by up to 300 ms: the entry had already hid
 * itself for the morph, so the first open showed nothing for a moment before
 * the panel grew (2026-12-24). Here the panel renders in the same commit as
 * the tap once its chunk is loaded, and otherwise as soon as it arrives. The
 * entry stays visible until then, because the panel hides its own anchor.
 */
export default function LazySearchPanel(props: ComponentProps<Panel>) {
  const [SearchPanel, setSearchPanel] = useState<Panel | null>(() => loaded);
  useEffect(() => {
    if (SearchPanel) return;
    let live = true;
    preloadSearchPanel().then(
      (panel) => {
        if (live) setSearchPanel(() => panel);
      },
      () => {
        /* offline: the entry stays visible and the next tap retries */
      },
    );
    return () => {
      live = false;
    };
  }, [SearchPanel, props.open]);
  return SearchPanel ? <SearchPanel {...props} /> : null;
}
