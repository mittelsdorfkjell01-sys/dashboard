import { t } from "i18next";
import { decodeFieldTile, NO_DECOMPRESS, type DecodedFieldTile } from "./fieldTile";
import type { DecodeRequest, DecodeResponse } from "./fieldDecode.worker";

/**
 * Field tiles unpacked in a Web Worker (option 14, 2026-12-29): gunzip and
 * the Int16 → Float32 conversion of every variable ran on the main thread,
 * one tile after another while a pan or the clock asked for a new view. The
 * packed bytes go to the worker and the arrays come back, both transferred.
 * Without workers (tests, an old browser, a worker that failed to start) the
 * tile is decoded here as before.
 */
let worker: Worker | null = null;
let broken = typeof Worker === "undefined";
let nextId = 0;
const waiting = new Map<number, { resolve: (tile: DecodedFieldTile) => void; reject: (error: Error) => void }>();

function ensureWorker(): Worker | null {
  if (broken) return null;
  if (worker) return worker;
  try {
    worker = new Worker(new URL("./fieldDecode.worker.ts", import.meta.url), { type: "module" });
  } catch {
    broken = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<DecodeResponse>) => {
    const entry = waiting.get(event.data.id);
    if (!entry) return;
    waiting.delete(event.data.id);
    if ("tile" in event.data) entry.resolve(event.data.tile);
    else entry.reject(translated(new Error(event.data.error)));
  };
  // A worker that cannot run: everything waiting, and all later tiles, here.
  worker.onerror = () => {
    broken = true;
    worker?.terminate();
    worker = null;
    for (const [id, entry] of waiting) {
      waiting.delete(id);
      // The bytes were moved to the dead worker: the caller fetches again.
      entry.reject(new Error(t("map.tileUnavailable", { status: 0 })));
    }
  };
  return worker;
}

function translated(error: Error): Error {
  return error.message === NO_DECOMPRESS ? new Error(t("map.noDecompress")) : error;
}

/** Decodes one packed field tile, off the main thread where it can. `packed` is handed over (detached). */
export function decodeFieldTileOffThread(key: string, packed: ArrayBuffer): Promise<DecodedFieldTile> {
  const target = ensureWorker();
  if (!target) return decodeFieldTile(key, packed).catch((error: unknown) => { throw error instanceof Error ? translated(error) : error; });
  return new Promise((resolve, reject) => {
    const id = (nextId += 1);
    waiting.set(id, { resolve, reject });
    target.postMessage({ id, key, packed } satisfies DecodeRequest, [packed]);
  });
}
