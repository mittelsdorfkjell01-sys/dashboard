import { useEffect, useState } from "react";
import { useLocation } from "react-router-dom";

/**
 * Per-history-entry memory: what a page looked like when the visitor left it.
 *
 * A step back (the page's back arrow or the browser's) should land where the
 * visitor was — the same catalogue page, filters and scroll position on the
 * landing page, not a fresh page at the top (2026-12-10). React Router gives
 * every history entry a `key`; the values below are stored against that key
 * (plus the path, because every directly opened entry shares the key
 * "default"), so a new visit starts fresh and a return restores.
 *
 * Kept in sessionStorage too, so a return from another site or a reload of
 * the tab still finds them. Bounded, oldest entries dropped first.
 */

const STORAGE_KEY = "swd-history-entries";
const MAX_ENTRIES = 60;

type EntryRecord = Record<string, unknown>;

function load(): Map<string, EntryRecord> {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as [string, EntryRecord][];
    return Array.isArray(parsed) ? new Map(parsed) : new Map();
  } catch {
    return new Map();
  }
}

const entries: Map<string, EntryRecord> = typeof window === "undefined" ? new Map() : load();
let persistTimer = 0;

function writeStorage() {
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...entries]));
  } catch {
    // Private mode or a full quota: memory still works for this tab.
  }
}

function persist() {
  if (persistTimer || typeof window === "undefined") return;
  persistTimer = window.setTimeout(() => {
    persistTimer = 0;
    writeStorage();
  }, 250);
}

/** Write pending entries now: a hidden or closing tab runs no more timers. */
export function flushHistoryEntries(): void {
  if (typeof window === "undefined") return;
  if (persistTimer) {
    window.clearTimeout(persistTimer);
    persistTimer = 0;
  }
  writeStorage();
}

/** The id of a history entry: React Router's key plus the path. */
export function historyEntryId(location: { key: string; pathname: string }): string {
  return `${location.key}|${location.pathname}`;
}

export function readHistoryEntry<T>(id: string, name: string): T | undefined {
  return entries.get(id)?.[name] as T | undefined;
}

export function writeHistoryEntry(id: string, name: string, value: unknown): void {
  const record = entries.get(id) ?? {};
  record[name] = value;
  // Re-insert so the most recently used entries survive the size bound.
  entries.delete(id);
  entries.set(id, record);
  persist();
}

/**
 * `useState` that belongs to the current history entry: a return to this
 * entry starts from the value the visitor left, a new visit from `initial`.
 * Use it only for plain JSON values.
 */
export function useHistoryEntryState<T>(name: string, initial: T) {
  const location = useLocation();
  const id = historyEntryId(location);
  const [value, setValue] = useState<T>(() => readHistoryEntry<T>(id, name) ?? initial);
  useEffect(() => {
    writeHistoryEntry(id, name, value);
  }, [id, name, value]);
  return [value, setValue] as const;
}
