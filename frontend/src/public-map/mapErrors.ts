import { t } from "i18next";

/**
 * What can go wrong on /map, as fixed sentences (option 5, 2026-12-28).
 * Technical messages (a WebGL failure, a fetch error, a stack) never reach the
 * page: they go to the console for whoever debugs, the page shows one
 * translated sentence per kind and "Erneut versuchen".
 */
export type MapErrorKind = "start" | "webgl" | "data";

const KEYS = { start: "map.startFailed", webgl: "map.noWebgl", data: "map.dataFailed" } as const;

export function mapErrorText(kind: MapErrorKind): string {
  return t(KEYS[kind]);
}

/** Logs the technical cause and returns the sentence for the page. */
export function reportMapError(kind: MapErrorKind, cause: unknown): string {
  console.warn(`[map] ${kind}`, cause);
  return mapErrorText(kind);
}

export const MAP_ERROR_KINDS = Object.keys(KEYS) as MapErrorKind[];
