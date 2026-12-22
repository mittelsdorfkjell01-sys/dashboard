// Public account API. Talks to the FastAPI /account endpoints (see
// app/api/account.py). Auth is an httpOnly session cookie set by the server —
// this module never sees a token; `request` sends credentials on every call.
//
// Favourites and submissions expose a SYNCHRONOUS read surface (isFavorite,
// listFavorites, listMySubmissions) because the UI reads them during render. We
// back that with a small in-memory cache that `hydrate()` fills from the server
// once a session is established, then broadcast FAVORITES_EVENT / SUBMISSIONS_EVENT
// so mounted components re-read. Mutations update the cache only after the
// server confirms them.

import { API_BASE, ApiError, request } from "./api";
import { hasSessionHint } from "./api/client";
import { trackEvent } from "./events";
import {
  deletesUnvisitedStorage, GUEST_LIMIT, GUEST_LIST_LIMIT, hasSavedMarker, isGuestSavedKey,
  newLocalId, readGuestSaved, writeGuestSaved, type GuestSaved,
} from "./guestSaved";
import { t } from "i18next";

export interface Account {
  id: string;
  email: string;
  displayName: string;
  createdAt: string; // ISO
  emailVerified: boolean;
  pendingEmail: string | null;
  mailAvailable: boolean;
  preferences: {
    units?: { wind: "kn" | "bft" | "ms"; wave: "m" | "ft"; temp: "c" | "f"; distance: "km" | "mi" };
    sports?: string[];
    conditions?: Partial<Record<SportKey, SportConditions>>;
    submissionEmails?: boolean;
    /** The rider's own starting point for routes; `null` = deliberately removed. */
    mapLocation?: MapLocation | null;
  };
}

export interface MapLocation {
  lat: number;
  lon: number;
  source: "gps" | "manual";
}

export type SportKey = "surf" | "windsurf" | "kitesurf" | "wing";

/** Canonical account thresholds: knots, metres and degrees Celsius. */
export interface SportConditions {
  windMinKn?: number | null;
  windMaxKn?: number | null;
  waveMinM?: number | null;
  waveMaxM?: number | null;
  waterTempMinC?: number | null;
}

export interface FavoriteSpot {
  id: string;
  name: string;
  region?: string | null;
  regionId?: string | null;
  sports?: string[];
  levels?: string[];
  waterCharacter?: string[];
  addedAt: string;
  /** The visitor's own lists this spot is in. */
  listIds?: string[];
}
/** A list the visitor named; "all saved spots" is not one of them. */
export interface FavoriteList {
  id: string;
  name: string;
}
export interface VisitedSpot {
  id: string;
  spotId: string;
  name: string;
  region?: string | null;
  sports?: string[];
  visitedAt: string;
  outcome: "worthwhile" | "neutral" | "not_worthwhile" | null;
  notes: string | null;
}

// Mirrors the backend submission lifecycle (app/admin/moderation.py): a proposal
// is "pending", becomes "merged" once an admin turns it into a (draft) spot, or
// "rejected". The UI maps these to badges with a safe fallback for any value it
// does not recognise.
export type SubmissionStatus = "pending" | "merged" | "rejected" | "withdrawn";
export interface MySubmission {
  id: string;
  name: string;
  status: SubmissionStatus;
  createdAt: string;
  updatedAt?: string | null;
  reviewedAt?: string | null;
  reviewNote?: string | null;
  resultingSpotId?: string | null;
  publishedSpotId?: string | null;
  regionId?: string | null;
  lat?: number | null;
  lon?: number | null;
  sports?: string[];
}

export type CollectionStatus = "idle" | "loading" | "ready" | "error";
export interface CollectionState<T> { items: T[]; status: CollectionStatus; error: string | null; hasMore?: boolean }
export interface AccountActivity {
  id: string;
  kind: "rating" | "tip" | "image" | "correction";
  spotId: string | null;
  createdAt: string;
  status: string;
  reviewNote?: string | null;
}

export type RiderLevel = "beginner" | "advanced" | "expert" | "competition";
export type TravelMode = "day_trip" | "weekend" | "trip" | "camper";
export type BoardType = "twintip" | "surfboard" | "foil" | "bigair_twintip";
export type GearKind =
  | "kite" | "board" | "foil" | "surfboard" | "kiteboard" | "bar"
  | "harness" | "wetsuit" | "windsurf" | "foil_component"
  | "wing" | "sail" | "mast" | "boom" | "fin" | "helmet" | "vest" | "shoes" | "other";

export interface RiderProfile {
  weightKg: number | null;
  homeLocation: { lat: number; lon: number } | null;
  maxTravelKm: number | null;
  travelMode: TravelMode;
  availability: number[];
  minWaterTempC: number | null;
  excludedBottoms: string[];
  profileVersion: number;
}

export interface RiderSportProfile {
  sport: SportKey;
  level: RiderLevel | null;
  styleWeights: Record<string, number>;
  preferredWaterCharacter: string[];
  profileVersion: number;
}

export interface GearItem {
  id: string;
  /** Every sport it is used for; empty for clothing and protection. */
  sports: SportKey[];
  kind: GearKind;
  /** A product of one's own, when it is not from the catalogue. */
  brandText: string | null;
  modelText: string | null;
  /** Area in m² (kite, wing, sail); every other size is text. */
  size: number | null;
  sizeText: string | null;
  note: string | null;
  boardType: BoardType | null;
  catalogSizeVariantId: string | null;
  catalogColorVariantId: string | null;
  catalogItem: GearCatalogItem | null;
  active: boolean;
  sortOrder: number;
  profileVersion: number;
}

export interface GearCatalogSource {
  title: string;
  publisher: string;
  url: string;
  type: string;
  checkedAt: string;
}

export interface GearCatalogClaim {
  field: string;
  group: "identity" | "dimensions" | "geometry" | "construction" | "performance" | "compatibility" | "appearance" | "other";
  value: Record<string, string | number>;
  unit: string | null;
  status: "unverified" | "review" | "verified" | "conflict";
  verifiedAt: string | null;
  uncertainty: string | null;
  source: GearCatalogSource;
}

export interface GearCompatibility {
  targetCategory: string;
  targetProductVersionId: string | null;
  targetProduct: {
    id: string;
    brand: { slug: string; name: string };
    category: string;
    name: string;
    season: string;
  } | null;
  relation: "requires" | "compatible" | "recommended" | "incompatible";
  specification: Record<string, string | number | boolean | null>;
  status: "unverified" | "review" | "verified" | "conflict";
  verifiedAt: string | null;
  notes: string | null;
  source: GearCatalogSource;
}

export interface GearUseProfile {
  sport: "kitesurf" | "windsurf" | "wingfoil" | "surfing";
  discipline: "all_round" | "freeride" | "big_air" | "wave" | "freestyle" | "foil" | "race" | "school";
  condition: "all_conditions" | "light_wind" | "moderate_wind" | "strong_wind" | "waves" | "flat_water" | "gusty";
  suitability: "designed_for" | "suitable" | "limited" | "not_recommended";
  sizeVariantId: string | null;
  status: "unverified" | "review" | "verified" | "conflict";
  verifiedAt: string | null;
  notes: string | null;
  source: GearCatalogSource;
}

export interface GearCatalogItem {
  catalogSizeVariantId: string;
  brand: { slug: string; name: string };
  category: string;
  name: string;
  model: string;
  subtype: string | null;
  season: string;
  modelYear: number | null;
  identityStatus: "unverified" | "review" | "verified" | "conflict";
  size: { label: string; value: number | null; unit: string | null };
  colors: Array<{
    id: string;
    code: string;
    name: string | null;
    palette: Record<string, string>;
    specifications: GearCatalogClaim[];
  }>;
  specifications: GearCatalogClaim[];
  compatibility: GearCompatibility[];
  useProfiles: GearUseProfile[];
  selectedColorVariantId?: string | null;
}

export type GearItemInput = Omit<GearItem, "id" | "profileVersion" | "catalogItem">;

/** Thrown for expected, user-facing failures (duplicate email, bad password …).
 *  `status` is the HTTP status, for the few callers that branch on it (428 on
 *  the confirmation page: "choose the password here"). */
export class AccountError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

export const FAVORITES_EVENT = "swd:favorites";
export const SUBMISSIONS_EVENT = "swd:submissions";
export const VISITS_EVENT = "swd:visits";

/** Run an account request, surfacing the server's German detail as an
 *  AccountError the pages already know how to display. */
async function call<T>(path: string, init?: RequestInit): Promise<T> {
  try {
    return await request<T>(path, init);
  } catch (e) {
    if (e instanceof ApiError) throw new AccountError(e.message, e.status);
    throw e;
  }
}

// --- in-memory caches ------------------------------------------------------

let favCache: FavoriteSpot[] = [];
let listCache: FavoriteList[] = [];
/** Signed in, the account holds the saved spots; signed out, this browser. */
let signedIn: boolean | null = null; // null: the session has not been looked up yet
const isGuest = () => !(signedIn ?? hasSessionHint());
let subsCache: MySubmission[] = [];
let visitsCache: VisitedSpot[] = [];
let favoritesStatus: CollectionStatus = "idle";
let submissionsStatus: CollectionStatus = "idle";
let visitsStatus: CollectionStatus = "idle";
let favoritesError: string | null = null;
let submissionsError: string | null = null;
let visitsError: string | null = null;
let submissionsHasMore = false;

function emit(name: string): void {
  window.dispatchEvent(new CustomEvent(name));
}

/** Signed out: nothing of the account stays, the browser's own list shows. */
function clearCaches(): void {
  signedIn = false;
  showGuestSaved(readGuestSaved(), false);
  subsCache = [];
  visitsCache = [];
  submissionsStatus = visitsStatus = "idle";
  favoritesError = submissionsError = visitsError = null;
  submissionsHasMore = false;
  emit(FAVORITES_EVENT);
  emit(SUBMISSIONS_EVENT);
  emit(VISITS_EVENT);
}

/** Load the signed-in user's favourites + submissions into the cache. Called
 *  after a session is confirmed; failures remain visible for explicit retry. */
export async function refreshFavorites(): Promise<void> {
  if (isGuest()) {
    showGuestSaved(readGuestSaved());
    return;
  }
  favoritesStatus = "loading";
  favoritesError = null;
  emit(FAVORITES_EVENT);
  try {
    showAccountSaved(await call<SavedResponse>("/account/favorites"));
  } catch (error) {
    favoritesStatus = "error";
    favoritesError = error instanceof Error ? error.message : t("auth.favoritesFailed");
  }
  emit(FAVORITES_EVENT);
}

export async function refreshSubmissions(): Promise<void> {
  submissionsStatus = "loading";
  submissionsError = null;
  emit(SUBMISSIONS_EVENT);
  try {
    const page = await call<{ items: MySubmission[]; hasMore: boolean }>("/account/submissions?limit=50&offset=0");
    subsCache = page.items;
    submissionsHasMore = page.hasMore;
    submissionsStatus = "ready";
  } catch (error) {
    submissionsStatus = "error";
    submissionsError = error instanceof Error ? error.message : t("auth.submissionsFailed");
  }
  emit(SUBMISSIONS_EVENT);
}

export async function refreshVisits(): Promise<void> {
  visitsStatus = "loading";
  visitsError = null;
  emit(VISITS_EVENT);
  try {
    visitsCache = (await call<{ items: VisitedSpot[] }>("/account/visits")).items;
    visitsStatus = "ready";
  } catch (error) {
    visitsStatus = "error";
    visitsError = error instanceof Error ? error.message : t("auth.visitsFailed");
  }
  emit(VISITS_EVENT);
}

interface SavedResponse { items: FavoriteSpot[]; lists?: FavoriteList[] }

function showAccountSaved(saved: SavedResponse): void {
  favCache = saved.items;
  listCache = saved.lists ?? [];
  favoritesStatus = "ready";
}

function showGuestSaved(saved: GuestSaved, announce = true): void {
  favCache = saved.spots;
  listCache = saved.lists;
  favoritesStatus = "ready";
  favoritesError = null;
  if (announce) emit(FAVORITES_EVENT);
}

// Another tab saved something.
if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (isGuest() && isGuestSavedKey(event.key)) showGuestSaved(readGuestSaved());
  });
}

/** Store a guest's change, then show it. Where the browser deletes unvisited
 *  storage, the server's marker cookie follows; it is only a reminder, so a
 *  failed request changes nothing. */
function saveGuest(change: (saved: GuestSaved) => GuestSaved): void {
  const next = change(readGuestSaved());
  try {
    writeGuestSaved(next);
  } catch {
    throw new AccountError(t("favorites.storageFailed"));
  }
  showGuestSaved(next);
  syncSavedMarker(next.spots.length > 0);
}

export function syncSavedMarker(hasSpots: boolean): void {
  if (hasSavedMarker() === hasSpots || (hasSpots && !deletesUnvisitedStorage())) return;
  void request<void>("/account/saved-marker", { method: hasSpots ? "PUT" : "DELETE" }).catch(() => undefined);
}

let merging: Promise<void> | null = null;

/** Move what was saved without an account into it, then empty the browser's
 *  copy. If the server refuses, the copy stays and the next visit tries again. */
async function takeOverGuestSaved(): Promise<void> {
  const local = readGuestSaved();
  if (local.spots.length === 0 && local.lists.length === 0) return refreshFavorites();
  try {
    showAccountSaved(await call<SavedResponse>("/account/favorites/merge", {
      method: "POST",
      body: JSON.stringify({
        spots: local.spots.slice(0, GUEST_LIMIT).map(({ id, addedAt }) => ({ id, addedAt })),
        lists: local.lists.slice(0, GUEST_LIST_LIMIT).map((list) => ({
          name: list.name,
          spotIds: local.spots.filter((spot) => spot.listIds?.includes(list.id)).map((spot) => spot.id),
        })),
      }),
    }));
  } catch {
    return refreshFavorites();
  }
  try {
    writeGuestSaved({ spots: [], lists: [] });
  } catch { /* merging again later adds nothing twice */ }
  syncSavedMarker(false);
  emit(FAVORITES_EVENT);
}

async function hydrate(): Promise<void> {
  signedIn = true;
  merging ??= takeOverGuestSaved().finally(() => { merging = null; });
  await Promise.all([merging, refreshSubmissions(), refreshVisits()]);
}

// --- auth / session --------------------------------------------------------

/** Resolve the current session (or null). Hydrates the caches on success. Used
 *  by AuthContext on mount and after auth changes. */
export async function fetchSession(): Promise<Account | null> {
  // A guest has no session cookie, and asking anyway made every first visit
  // log a red 401 for /account/me (F15). The endpoint stays 401 — that is its
  // contract — the guest just is not asked.
  if (!hasSessionHint()) {
    clearCaches();
    return null;
  }
  try {
    const me = await request<Account>("/account/me");
    await hydrate();
    return me;
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      clearCaches();
      return null;
    }
    throw e;
  }
}

/** The password is chosen here; the confirmation link opened in this browser
 *  then confirms with it (an httpOnly device cookie the server set). Accepting
 *  the terms also confirms the minimum age, which the terms state. */
export async function register(input: {
  email: string;
  displayName: string;
  password: string;
  acceptedTerms: boolean;
}): Promise<void> {
  await call<{ accepted: boolean; message: string }>("/account/register", {
    method: "POST",
    body: JSON.stringify({
      email: input.email,
      displayName: input.displayName,
      password: input.password,
      acceptedTerms: input.acceptedTerms,
    }),
  });
}

/** Sign in with Google / Apple: which providers the server has configured.
 *  An unreachable server or an older one reports none, so no button is shown
 *  that could not work. */
export type OAuthProvider = "google" | "apple";
export async function oauthProviders(): Promise<Record<OAuthProvider, boolean>> {
  try {
    return await request<Record<OAuthProvider, boolean>>("/account/oauth/providers");
  } catch {
    return { google: false, apple: false };
  }
}

/** A full-page navigation, not a fetch: the provider's sign-in page has to
 *  open in the browser, and the server binds the flow to it with a cookie. */
export function oauthStartUrl(provider: OAuthProvider, redirect: string): string {
  return `${API_BASE}/account/oauth/${provider}/start?redirect=${encodeURIComponent(redirect)}`;
}

export async function login(input: {
  email: string;
  password: string;
}): Promise<Account> {
  const acc = await call<Account>("/account/login", {
    method: "POST",
    body: JSON.stringify(input),
  });
  // The password was right, but a browser that blocks the session cookie
  // (e.g. inside an embedded window) would look signed in while every account
  // page fails. Ask once whether the session really holds.
  try {
    await request<Account>("/account/me");
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) {
      clearCaches();
      throw new AccountError(t("auth.cookieBlocked"));
    }
  }
  await hydrate();
  return acc;
}

export async function logout(): Promise<void> {
  try {
    await request("/account/logout", { method: "POST" });
  } finally {
    clearCaches();
  }
}

export async function updateProfile(patch: {
  displayName?: string;
}): Promise<Account> {
  return call<Account>("/account/profile", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export const requestEmailChange = (email: string, password: string) =>
  call<Account>("/account/email/change", { method: "POST", body: JSON.stringify({ email, password }) });

export const confirmEmail = (token: string, password?: string) =>
  call<Account>("/account/email/confirm", { method: "POST", body: JSON.stringify({ token, password }) });

export const requestPasswordReset = (email: string) =>
  call<{ accepted: boolean }>("/account/password-reset/request", { method: "POST", body: JSON.stringify({ email }) });

export const confirmPasswordReset = (token: string, password: string) =>
  call<void>("/account/password-reset/confirm", { method: "POST", body: JSON.stringify({ token, password }) });

let preferencesQueue: Promise<void> = Promise.resolve();

/** Serialize independent settings panels so the last server snapshot wins. */
export function updatePreferences(patch: Account["preferences"]): Promise<Account> {
  const operation = preferencesQueue.then(() => call<Account>("/account/preferences", {
    method: "PATCH", body: JSON.stringify(patch),
  }));
  preferencesQueue = operation.then(() => undefined, () => undefined);
  return operation;
}

export const fetchAccountActivity = () =>
  call<{ items: AccountActivity[] }>("/account/activity");

export async function changePassword(oldPw: string, newPw: string): Promise<void> {
  await call<void>("/account/password", {
    method: "POST",
    body: JSON.stringify({ oldPassword: oldPw, newPassword: newPw }),
  });
}

export async function downloadAccountExport(): Promise<void> {
  const data = await call<Record<string, unknown>>("/account/export");
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "surfwinddata-export.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

export async function deleteAccount(password: string): Promise<void> {
  await call<void>("/account", {
    method: "DELETE",
    body: JSON.stringify({ password }),
  });
  clearCaches();
}

// --- favourites ------------------------------------------------------------

export function listFavorites(): FavoriteSpot[] {
  return favCache;
}

export function getFavoriteLists(): FavoriteList[] {
  return listCache;
}

/** Same rule as the server: names differ by more than case and spaces. */
function checkedListName(name: string, except?: string): string {
  const clean = name.split(/\s+/).filter(Boolean).join(" ").slice(0, 60);
  if (!clean) throw new AccountError(t("favorites.lists.nameMissing"));
  if (listCache.some((list) => list.id !== except && list.name.toLowerCase() === clean.toLowerCase()))
    throw new AccountError(t("favorites.lists.nameTaken"));
  return clean;
}

export async function createFavoriteList(name: string): Promise<FavoriteList> {
  const clean = checkedListName(name);
  if (listCache.length >= GUEST_LIST_LIMIT) throw new AccountError(t("favorites.lists.limit", { count: GUEST_LIST_LIMIT }));
  if (isGuest()) {
    const list = { id: newLocalId(), name: clean };
    saveGuest((saved) => ({ ...saved, lists: [...saved.lists, list] }));
    return list;
  }
  const list = await call<FavoriteList>("/account/favorites/lists", {
    method: "POST", body: JSON.stringify({ name: clean }),
  });
  listCache = [...listCache, list];
  emit(FAVORITES_EVENT);
  return list;
}

export async function renameFavoriteList(id: string, name: string): Promise<void> {
  const clean = checkedListName(name, id);
  const rename = (lists: FavoriteList[]) => lists.map((list) => (list.id === id ? { ...list, name: clean } : list));
  if (isGuest()) {
    saveGuest((saved) => ({ ...saved, lists: rename(saved.lists) }));
    return;
  }
  await call<FavoriteList>(`/account/favorites/lists/${id}`, { method: "PATCH", body: JSON.stringify({ name: clean }) });
  listCache = rename(listCache);
  emit(FAVORITES_EVENT);
}

/** Only the list goes; its spots stay saved. */
export async function deleteFavoriteList(id: string): Promise<void> {
  const without = ({ spots, lists }: GuestSaved): GuestSaved => ({
    lists: lists.filter((list) => list.id !== id),
    spots: spots.map((spot) => ({ ...spot, listIds: spot.listIds?.filter((listId) => listId !== id) })),
  });
  if (isGuest()) {
    saveGuest(without);
    return;
  }
  await call<void>(`/account/favorites/lists/${id}`, { method: "DELETE" });
  const next = without({ spots: favCache, lists: listCache });
  favCache = next.spots;
  listCache = next.lists;
  emit(FAVORITES_EVENT);
}

/** Put a saved spot into exactly these lists. */
export async function setSpotLists(spotId: string, listIds: string[]): Promise<void> {
  const assign = (spots: FavoriteSpot[]) => spots.map((spot) => (spot.id === spotId ? { ...spot, listIds } : spot));
  if (isGuest()) {
    saveGuest((saved) => ({ ...saved, spots: assign(saved.spots) }));
    return;
  }
  const previous = favCache.find((spot) => spot.id === spotId)?.listIds ?? [];
  favCache = assign(favCache);
  emit(FAVORITES_EVENT);
  try {
    await call<void>(`/account/favorites/${spotId}/lists`, { method: "PUT", body: JSON.stringify({ listIds }) });
  } catch (error) {
    favCache = favCache.map((spot) => (spot.id === spotId ? { ...spot, listIds: previous } : spot));
    emit(FAVORITES_EVENT);
    throw error;
  }
}

export function getVisitsState(): CollectionState<VisitedSpot> {
  return { items: visitsCache, status: visitsStatus, error: visitsError };
}

export function isVisited(spotId: string): boolean {
  return visitsCache.some((visit) => visit.spotId === spotId);
}

/** Record a visit optimistically: a provisional entry (today, or the given
 *  date) appears at once and is replaced by the server's row; a refusal
 *  restores what was there before and rethrows. */
export async function markVisited(
  spotId: string,
  input: { visitedAt?: string; outcome?: VisitedSpot["outcome"]; notes?: string | null } = {},
): Promise<VisitedSpot> {
  const localToday = () => {
    const date = new Date();
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  };
  const body = {
    visitedAt: input.visitedAt ?? localToday(),
    outcome: input.outcome ?? null,
    notes: input.notes ?? null,
  };
  const previous = visitsCache.find((item) => item.spotId === spotId) ?? null;
  const provisional: VisitedSpot = {
    id: previous?.id ?? `pending-${spotId}`,
    spotId,
    name: previous?.name ?? "",
    region: previous?.region ?? null,
    sports: previous?.sports ?? [],
    ...body,
  };
  visitsCache = [provisional, ...visitsCache.filter((item) => item.spotId !== spotId)];
  emit(VISITS_EVENT);
  let visit: VisitedSpot;
  try {
    visit = await call<VisitedSpot>(`/account/visits/${spotId}`, {
      method: "PUT",
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (visitsCache.some((item) => item === provisional)) {
      visitsCache = previous
        ? visitsCache.map((item) => (item === provisional ? previous : item))
        : visitsCache.filter((item) => item !== provisional);
      emit(VISITS_EVENT);
    }
    throw error;
  }
  visitsCache = [visit, ...visitsCache.filter((item) => item.spotId !== spotId)];
  emit(VISITS_EVENT);
  trackEvent("session_checkin", { spotId, surface: "spot" });
  return visit;
}

export async function unmarkVisited(spotId: string): Promise<void> {
  const index = visitsCache.findIndex((item) => item.spotId === spotId);
  const removed = index >= 0 ? visitsCache[index] : null;
  visitsCache = visitsCache.filter((item) => item.spotId !== spotId);
  emit(VISITS_EVENT);
  try {
    await call<void>(`/account/visits/${spotId}`, { method: "DELETE" });
  } catch (error) {
    if (removed && !visitsCache.some((item) => item.spotId === spotId)) {
      visitsCache = [...visitsCache.slice(0, index), removed, ...visitsCache.slice(index)];
      emit(VISITS_EVENT);
    }
    throw error;
  }
}

// --- private rider setup --------------------------------------------------

export const getRiderProfile = () => call<RiderProfile>("/account/rider-profile");

export const putRiderProfile = (profile: Omit<RiderProfile, "profileVersion">) =>
  call<RiderProfile>("/account/rider-profile", {
    method: "PUT", body: JSON.stringify(profile),
  });

export const getRiderSportProfile = (sport: SportKey) =>
  call<RiderSportProfile>(`/account/rider-profile/${sport}`);

export const putRiderSportProfile = (
  sport: SportKey,
  profile: Pick<RiderSportProfile, "level" | "styleWeights" | "preferredWaterCharacter">,
) => call<RiderSportProfile>(`/account/rider-profile/${sport}`, {
  method: "PUT", body: JSON.stringify(profile),
});

export const getGear = async (sport?: SportKey) =>
  (await call<{ items: GearItem[] }>(`/account/gear${sport ? `?sport=${sport}` : ""}`)).items;

/** Names and sizes only: a category can hold thousands of sizes. */
export const getGearCatalog = async (category = "kite") =>
  (await call<{ items: GearCatalogItem[] }>(`/account/gear-catalog?category=${encodeURIComponent(category)}&details=false`)).items;

export const createGearItem = (item: GearItemInput) =>
  call<GearItem>("/account/gear", { method: "POST", body: JSON.stringify(item) });

export const updateGearItem = (id: string, item: GearItemInput) =>
  call<GearItem>(`/account/gear/${id}`, { method: "PUT", body: JSON.stringify(item) });

export const deleteGearItem = (id: string) =>
  call<void>(`/account/gear/${id}`, { method: "DELETE" });

export function getFavoritesState(): CollectionState<FavoriteSpot> {
  return { items: favCache, status: favoritesStatus, error: favoritesError };
}

export function isFavorite(spotId: string): boolean {
  return favCache.some((f) => f.id === spotId);
}

/** Toggle a spot's favourite state optimistically: the cache (and every
 *  listener) flips at once, the request follows, and a refusal puts the entry
 *  back where it was before the error is rethrown to the caller. */
export async function toggleFavorite(spot: {
  id: string;
  name: string;
  region?: string | null;
  sports?: string[];
}): Promise<boolean> {
  if (favCache.some((f) => f.id === spot.id)) {
    await removeFavorite(spot.id);
    return false;
  }
  const entry: FavoriteSpot = {
    id: spot.id,
    name: spot.name,
    region: spot.region ?? null,
    sports: spot.sports ?? [],
    addedAt: new Date().toISOString(),
    listIds: [],
  };
  if (isGuest()) {
    if (favCache.length >= GUEST_LIMIT) throw new AccountError(t("favorites.guestLimit", { count: GUEST_LIMIT }));
    saveGuest((saved) => ({ ...saved, spots: [entry, ...saved.spots.filter((f) => f.id !== entry.id)] }));
    trackEvent("favorite_add", { spotId: spot.id, surface: "spot" });
    return true;
  }
  favCache = [entry, ...favCache];
  emit(FAVORITES_EVENT);
  try {
    await call<void>(`/account/favorites/${spot.id}`, { method: "PUT" });
  } catch (error) {
    favCache = favCache.filter((f) => f !== entry);
    emit(FAVORITES_EVENT);
    throw error;
  }
  trackEvent("favorite_add", { spotId: spot.id, surface: "spot" });
  return true;
}

export async function removeFavorite(spotId: string): Promise<void> {
  if (isGuest()) {
    saveGuest((saved) => ({ ...saved, spots: saved.spots.filter((f) => f.id !== spotId) }));
    trackEvent("favorite_remove", { spotId, surface: "spot" });
    return;
  }
  const index = favCache.findIndex((f) => f.id === spotId);
  const removed = index >= 0 ? favCache[index] : null;
  favCache = favCache.filter((f) => f.id !== spotId);
  emit(FAVORITES_EVENT);
  try {
    await call<void>(`/account/favorites/${spotId}`, { method: "DELETE" });
  } catch (error) {
    if (removed && !favCache.some((f) => f.id === spotId)) {
      favCache = [...favCache.slice(0, index), removed, ...favCache.slice(index)];
      emit(FAVORITES_EVENT);
    }
    throw error;
  }
  trackEvent("favorite_remove", { spotId, surface: "spot" });
}

// --- my submissions --------------------------------------------------------

export function listMySubmissions(): MySubmission[] {
  return subsCache;
}

export function getSubmissionsState(): CollectionState<MySubmission> {
  return { items: subsCache, status: submissionsStatus, error: submissionsError, hasMore: submissionsHasMore };
}

export async function loadMoreSubmissions(): Promise<void> {
  if (!submissionsHasMore || submissionsStatus === "loading") return;
  submissionsStatus = "loading";
  emit(SUBMISSIONS_EVENT);
  try {
    const page = await call<{ items: MySubmission[]; hasMore: boolean }>(
      `/account/submissions?limit=50&offset=${subsCache.length}`
    );
    subsCache = [...subsCache, ...page.items];
    submissionsHasMore = page.hasMore;
    submissionsError = null;
    submissionsStatus = "ready";
  } catch (error) {
    submissionsError = error instanceof Error ? error.message : t("auth.moreSubmissionsFailed");
    submissionsStatus = "error";
  }
  emit(SUBMISSIONS_EVENT);
}

/** Propose a spot, with or without an account. With one, the stored row joins
 *  the visitor's own list; without one there is no list to join. */
export async function addSubmission(input: {
  name: string; regionId?: string; lat?: number; lon?: number; sports?: string[];
  /** Without an account: an optional address for questions, and the hidden
   *  field that only bots fill in. */
  email?: string; website?: string;
}): Promise<MySubmission> {
  const sub = await call<MySubmission>("/account/submissions", {
    method: "POST",
    body: JSON.stringify(input),
  });
  if (!isGuest()) {
    subsCache = [sub, ...subsCache];
    emit(SUBMISSIONS_EVENT);
  }
  return sub;
}

export async function withdrawSubmission(id: string): Promise<void> {
  await call<void>(`/account/submissions/${id}`, { method: "DELETE" });
  subsCache = subsCache.map((sub) => sub.id === id ? { ...sub, status: "withdrawn" } : sub);
  emit(SUBMISSIONS_EVENT);
}

export async function findSimilarSpots(q: string): Promise<{ id: string; name: string }[]> {
  return (await call<{ items: { id: string; name: string }[] }>(
    `/account/submissions/similar?q=${encodeURIComponent(q)}`
  )).items;
}
