import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../events", () => ({ trackEvent: vi.fn() }));

import {
  claimFirstSaveHint, deletesUnvisitedStorage, readGuestSaved, wasGuestSavedDeleted, writeGuestSaved,
} from "../guestSaved";

let store: Map<string, string>;
const cookie = { value: "" };

beforeEach(() => {
  store = new Map();
  cookie.value = "";
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("document", { get cookie() { return cookie.value; } });
});
afterEach(() => vi.unstubAllGlobals());

const spot = { id: "s1", name: "Baleal", region: "Peniche", sports: [], addedAt: "2026-12-22T10:00:00Z", listIds: ["l1", "gone"] };
const list = { id: "l1", name: "Dänemark 2027" };

describe("guest saved spots", () => {
  it("keeps spots and lists and drops references to lists that are gone", () => {
    writeGuestSaved({ spots: [spot] as never, lists: [list] as never });
    const saved = readGuestSaved();
    expect(saved.lists.map((entry) => entry.name)).toEqual(["Dänemark 2027"]);
    expect(saved.spots[0].listIds).toEqual(["l1"]);
  });

  it("reads broken or foreign content as nothing saved", () => {
    for (const raw of ["{", "[]", "42", '{"spots":"x","lists":[1,null]}', '{"spots":[{"id":1}]}']) {
      store.set("swd:saved-spots:v1", raw);
      expect(readGuestSaved()).toEqual({ spots: [], lists: [] });
    }
  });

  it("tells a list the browser removed from one the visitor emptied", () => {
    expect(wasGuestSavedDeleted()).toBe(false); // never saved anything
    cookie.value = "other=1; swd_saved=1";
    expect(wasGuestSavedDeleted()).toBe(true);
    writeGuestSaved({ spots: [], lists: [] });
    expect(wasGuestSavedDeleted()).toBe(false);
  });

  it("explains the first save only once", () => {
    expect([claimFirstSaveHint(), claimFirstSaveHint()]).toEqual([true, false]);
  });
});

describe("browsers that delete unvisited storage", () => {
  const webkit = "AppleWebKit/605.1.15 (KHTML, like Gecko)";
  it.each([
    ["Safari on a Mac", `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Version/19.0 Safari/605.1.15`, 0, true],
    ["Safari on an iPhone", `Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) ${webkit} Version/19.0 Mobile/15E148 Safari/604.1`, 5, true],
    ["Chrome on an iPhone", `Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) ${webkit} CriOS/143.0 Mobile/15E148 Safari/604.1`, 5, true],
    ["Chrome on a Mac", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36", 0, false],
    ["Chrome on Android", "Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36", 5, false],
    ["Firefox", "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0", 0, false],
  ])("%s", (_name, agent, touch, expected) => {
    expect(deletesUnvisitedStorage(agent, touch)).toBe(expected);
  });
});
