// A tiny stale-while-revalidate data cache — no external dependency. Caches
// fetch results by key in a module-level store shared across the app, so the
// same key resolves to one in-flight request and one cached value. Revisiting a
// page renders cached data instantly and refreshes in the background, instead of
// flashing a skeleton and re-fetching from scratch every time.

import { useCallback, useEffect, useSyncExternalStore } from "react";
import { ApiError } from "./api";
import { t } from "i18next";

const errMessage = (e: unknown) =>
  e instanceof ApiError ? e.message : t("ui.api.unexpected");

interface Entry<T> {
  data?: T;
  error?: string;
  errorStatus?: number;
  inflight?: Promise<void>;
  ts?: number;
}

const store = new Map<string, Entry<unknown>>();
const subscribers = new Map<string, Set<() => void>>();
const MAX_ENTRIES = 200;
const MAX_AGE_MS = 5 * 60 * 1000;
const versions = new Map<string, number>();

function storeEntry(key: string, entry: Entry<unknown>) {
  store.delete(key);
  store.set(key, entry);
  while (store.size > MAX_ENTRIES) {
    const oldestEvictable = [...store.entries()].find(
      ([candidate, value]) =>
        !value.inflight && !(subscribers.get(candidate)?.size),
    )?.[0];
    // Active consumers and in-flight requests are correctness state, not LRU
    // candidates. A temporary overflow is safer than detaching a mounted view.
    if (!oldestEvictable) break;
    store.delete(oldestEvictable);
    versions.delete(oldestEvictable);
  }
}

function notify(key: string) {
  subscribers.get(key)?.forEach((fn) => fn());
}

/** Subscribe to one immutable cache entry. Exported for non-React consumers
 * and focused cache-contract tests; React uses the same function below. */
export function subscribeToKey(key: string, listener: () => void): () => void {
  let set = subscribers.get(key);
  if (!set) {
    set = new Set();
    subscribers.set(key, set);
  }
  set.add(listener);
  return () => {
    set!.delete(listener);
    if (set!.size === 0) subscribers.delete(key);
  };
}

/** Fire (or join) a fetch for `key`, update the cache, then notify subscribers. */
export function revalidate<T>(
  key: string,
  fetcher: () => Promise<T>
): Promise<void> {
  const existing = store.get(key) as Entry<T> | undefined;
  if (existing?.inflight) return existing.inflight;
  const version = versions.get(key) ?? 0;

  const inflight = fetcher()
    .then((data) => {
      // A local mutation made while this request was in flight is newer than
      // its response. Never let that stale response erase the new item.
      if ((versions.get(key) ?? 0) === version) {
        storeEntry(key, { data, ts: Date.now() });
      }
    })
    .catch((err) => {
      const cur = store.get(key) as Entry<T> | undefined;
      const errorStatus = err instanceof ApiError ? err.status : 0;
      // Keep stale data on a background failure; only surface an error when
      // there is nothing cached to show.
      if (cur && cur.data !== undefined) {
        storeEntry(key, { data: cur.data, error: errMessage(err), errorStatus, ts: cur.ts });
      } else {
        storeEntry(key, { error: errMessage(err), errorStatus, ts: Date.now() });
      }
    })
    .finally(() => notify(key));

  storeEntry(key, { ...(existing ?? {}), inflight });
  notify(key);
  return inflight;
}

/** Read a cache entry (test/debug helper). */
export function peek<T>(key: string): Entry<T> | undefined {
  return store.get(key) as Entry<T> | undefined;
}

/** Cached data of every key starting with `prefix` (most recent last). */
export function peekPrefix(prefix: string): unknown[] {
  const found: unknown[] = [];
  store.forEach((entry, key) => {
    if (key.startsWith(prefix) && entry.data !== undefined) found.push(entry.data);
  });
  return found;
}

/** Clear the whole cache — used by tests. */
export function __resetCache() {
  store.clear();
  subscribers.clear();
  versions.clear();
}

/** Update cached data immediately and detach any older in-flight response. */
export function mutate<T>(key: string, update: (current: T | undefined) => T) {
  const existing = store.get(key) as Entry<T> | undefined;
  versions.set(key, (versions.get(key) ?? 0) + 1);
  storeEntry(key, { data: update(existing?.data), ts: Date.now() });
  notify(key);
}

export interface SwrState<T> {
  data: T | null;
  loading: boolean;
  refreshing: boolean;
  stale: boolean;
  error: string | null;
  errorStatus: number | null;
  reload: () => void;
}

export interface SwrOptions {
  maxAgeMs?: number;
  /** Avoid a duplicate mount request while cached data is still fresh. */
  revalidateOnMount?: "always" | "stale";
  refreshIntervalMs?: number;
  jitterRatio?: number;
  refreshOnFocus?: boolean;
  refreshOnReconnect?: boolean;
}

export const shouldRefreshWeather = (visibility: DocumentVisibilityState) => visibility === "visible";
export const refreshDelay = (intervalMs: number, jitterRatio = 0.1, random = Math.random) =>
  intervalMs + intervalMs * jitterRatio * random();

interface PersistentEnvelope<T> {
  version: 1;
  savedAt: number;
  data: T;
}

export interface PersistentSwrOptions {
  storageKey: string;
  maxAgeMs: number;
}

function browserStorage(): Storage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}

/** Seed the memory cache synchronously from a bounded, versioned public-data
 * snapshot. This makes a returning visitor's first paint independent of a
 * serverless/DB cold start; the normal SWR request still refreshes it. */
export function hydratePersistent<T>(
  key: string,
  options: PersistentSwrOptions,
  storage: Pick<Storage, "getItem" | "removeItem"> | null = browserStorage(),
  now = Date.now(),
): boolean {
  if (store.has(key) || !storage) return false;
  try {
    const raw = storage.getItem(options.storageKey);
    if (!raw) return false;
    const saved = JSON.parse(raw) as PersistentEnvelope<T>;
    if (
      saved?.version !== 1 ||
      !Number.isFinite(saved.savedAt) ||
      now - saved.savedAt > options.maxAgeMs ||
      saved.data == null
    ) {
      storage.removeItem(options.storageKey);
      return false;
    }
    // Preserve the original timestamp so consumers can distinguish a stale
    // instant fallback from newly fetched data. Mount still revalidates it.
    storeEntry(key, { data: saved.data, ts: saved.savedAt });
    return true;
  } catch {
    try { storage.removeItem(options.storageKey); } catch { /* unavailable */ }
    return false;
  }
}

function persistPublicData<T>(options: PersistentSwrOptions, data: T) {
  try {
    browserStorage()?.setItem(
      options.storageKey,
      JSON.stringify({ version: 1, savedAt: Date.now(), data } satisfies PersistentEnvelope<T>),
    );
  } catch {
    // Private mode/quota: the in-memory SWR cache remains fully functional.
  }
}

/**
 * Stale-while-revalidate data hook. A `null` key disables the fetch (for
 * dependent/conditional queries). The `key` fully identifies the request, so
 * `fetcher` is deliberately not a dependency.
 */
export function useSwr<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options: SwrOptions = {},
): SwrState<T> {
  const subscribe = useCallback(
    (listener: () => void) => key ? subscribeToKey(key, listener) : () => undefined,
    [key],
  );
  const getSnapshot = useCallback(
    () => key ? store.get(key) : undefined,
    [key],
  );
  const entry = useSyncExternalStore(
    subscribe,
    getSnapshot,
    getSnapshot,
  ) as Entry<T> | undefined;

  useEffect(() => {
    if (!key) return;
    const cached = store.get(key);
    const fresh = cached?.data !== undefined && cached.ts !== undefined &&
      Date.now() - cached.ts <= (options.maxAgeMs ?? MAX_AGE_MS);
    if (options.revalidateOnMount !== "stale" || !fresh) {
      void revalidate(key, fetcher);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => {
    if (!key) return;
    const refresh = () => { if (shouldRefreshWeather(document.visibilityState)) void revalidate(key, fetcher); };
    const onVisibility = () => { if (document.visibilityState === "visible") refresh(); };
    if (options.refreshOnFocus) window.addEventListener("focus", refresh);
    if (options.refreshOnReconnect) window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!options.refreshIntervalMs) return;
      timer = setTimeout(() => { refresh(); schedule(); }, refreshDelay(options.refreshIntervalMs, options.jitterRatio));
    };
    schedule();
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, options.refreshIntervalMs, options.jitterRatio, options.refreshOnFocus, options.refreshOnReconnect]);

  const expired = !!entry?.ts && Date.now() - entry.ts > (options.maxAgeMs ?? MAX_AGE_MS);
  const hasData = !!entry && entry.data !== undefined;
  return {
    data: hasData ? (entry!.data as T) : null,
    loading: !!key && !hasData && !entry?.error,
    refreshing: !!entry?.inflight && hasData,
    stale: hasData && expired,
    error: entry?.error ?? null,
    errorStatus: entry?.errorStatus ?? null,
    reload: () => {
      if (key) void revalidate(key, fetcher);
    },
  };
}

/** SWR for non-sensitive public catalogue data that should survive reloads. */
export function usePersistentSwr<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options: PersistentSwrOptions | null,
  swrOptions: SwrOptions = {},
): SwrState<T> {
  if (key && options) hydratePersistent<T>(key, options);
  return useSwr(key, async () => {
    const data = await fetcher();
    if (options) persistPublicData(options, data);
    return data;
  }, swrOptions);
}
