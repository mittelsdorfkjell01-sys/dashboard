/// <reference lib="webworker" />
import { decodeFieldTile, type DecodedFieldTile } from "./fieldTile";

/** Field tiles unpacked off the main thread (option 14, 2026-12-29); see fieldDecode.ts. */
export interface DecodeRequest { id: number; key: string; packed: ArrayBuffer }
export type DecodeResponse = { id: number; tile: DecodedFieldTile } | { id: number; error: string };

self.onmessage = async (event: MessageEvent<DecodeRequest>) => {
  const { id, key, packed } = event.data;
  try {
    const tile = await decodeFieldTile(key, packed);
    // The arrays move to the page, no copy.
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, tile } satisfies DecodeResponse, Object.values(tile.arrays).map((array) => array.buffer as ArrayBuffer));
  } catch (error) {
    (self as unknown as DedicatedWorkerGlobalScope).postMessage({ id, error: error instanceof Error ? error.message : String(error) } satisfies DecodeResponse);
  }
};
