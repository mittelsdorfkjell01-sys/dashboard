import { useSyncExternalStore } from "react";

/**
 * The maps' own light or dark (2026-12-25, owner's decision): every map is
 * light by default, in the dark site theme too; "Karte dunkel" under Ebenen
 * turns it dark. One choice per device, shared by /map, the Spot-Info map
 * and the map under the rose. Before, the maps followed the site theme.
 */
export type MapTheme = "light" | "dark";

const KEY = "sw-map-theme";
const listeners = new Set<() => void>();

export function readMapTheme(): MapTheme {
  try {
    return window.localStorage.getItem(KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

export function setMapTheme(theme: MapTheme): void {
  try {
    if (theme === "dark") window.localStorage.setItem(KEY, "dark");
    else window.localStorage.removeItem(KEY);
  } catch {
    // Private mode without storage: the choice holds for this page only.
  }
  memory = theme;
  for (const listener of listeners) listener();
}

/** Without storage the last choice still holds while the page lives. */
let memory: MapTheme | null = null;

function snapshot(): MapTheme {
  return memory ?? readMapTheme();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Another tab changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    memory = null;
    listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useMapTheme(): MapTheme {
  return useSyncExternalStore(subscribe, snapshot, () => "light");
}
