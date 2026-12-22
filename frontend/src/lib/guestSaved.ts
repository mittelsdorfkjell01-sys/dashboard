// What a visitor without an account has saved. It lives in this browser only
// and moves into the account at sign-in (lib/account `hydrate`).
//
// Safari deletes script-written storage after seven days without a visit. A
// cookie set by the server survives, so there it marks "this browser had saved
// spots": marker present but the key gone = the browser removed the list. An
// emptied list is stored as an empty list, never as a missing key.

import type { FavoriteList, FavoriteSpot } from "./account";

const KEY = "swd:saved-spots:v1";
const HINT_KEY = "swd:saved-hint:v1";
const MARKER = "swd_saved";
export const GUEST_LIMIT = 200;
export const GUEST_LIST_LIMIT = 30;

export interface GuestSaved {
  spots: FavoriteSpot[];
  lists: FavoriteList[];
}

const empty = (): GuestSaved => ({ spots: [], lists: [] });

function isSpot(value: unknown): value is FavoriteSpot {
  const spot = value as Partial<FavoriteSpot> | null;
  return typeof spot?.id === "string" && typeof spot.name === "string" && typeof spot.addedAt === "string";
}

function isList(value: unknown): value is FavoriteList {
  const list = value as Partial<FavoriteList> | null;
  return typeof list?.id === "string" && typeof list.name === "string";
}

/** Never throws: unreadable or foreign content counts as nothing saved. */
export function readGuestSaved(): GuestSaved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<GuestSaved> | null;
    if (!raw) return empty();
    const lists = Array.isArray(raw.lists) ? raw.lists.filter(isList) : [];
    const known = new Set(lists.map((list) => list.id));
    const spots = (Array.isArray(raw.spots) ? raw.spots.filter(isSpot) : []).map((spot) => ({
      ...spot,
      listIds: (spot.listIds ?? []).filter((id) => known.has(id)),
    }));
    return { spots, lists };
  } catch {
    return empty();
  }
}

/** Throws when the browser refuses to store (blocked or full). */
export function writeGuestSaved(saved: GuestSaved): void {
  localStorage.setItem(KEY, JSON.stringify(saved));
}

export const isGuestSavedKey = (key: string | null) => key === null || key === KEY;

/** Safari on any device, and every browser on iOS (they all run WebKit). */
export function deletesUnvisitedStorage(agent = navigator.userAgent, touchPoints = navigator.maxTouchPoints): boolean {
  if (/iPhone|iPad|iPod/.test(agent)) return true;
  // An iPad asks for the desktop site and then calls itself a Mac.
  if (/Macintosh/.test(agent) && touchPoints > 1) return true;
  return /Safari\//.test(agent) && !/Chrom(e|ium)\/|Edg\/|OPR\/|Android/.test(agent);
}

export function hasSavedMarker(): boolean {
  return document.cookie.split("; ").some((part) => part === `${MARKER}=1`);
}

/** The browser removed a list that was there before. */
export function wasGuestSavedDeleted(): boolean {
  try {
    return hasSavedMarker() && localStorage.getItem(KEY) === null;
  } catch {
    return false;
  }
}

/** True exactly once per browser: the first save explains where it is kept. */
export function claimFirstSaveHint(): boolean {
  try {
    if (localStorage.getItem(HINT_KEY)) return false;
    localStorage.setItem(HINT_KEY, "1");
    return true;
  } catch {
    return false;
  }
}

export function newLocalId(): string {
  return crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}
