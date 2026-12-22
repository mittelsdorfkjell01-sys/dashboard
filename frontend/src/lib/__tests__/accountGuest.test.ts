import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../events", () => ({ trackEvent: vi.fn() }));

type Module = typeof import("../account");
let account: Module;
let store: Map<string, string>;
let fetchMock: ReturnType<typeof vi.fn>;
const cookie = { value: "" };

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const stored = () => JSON.parse(store.get("swd:saved-spots:v1") ?? "null");
const spot = (id: string) => ({ id, name: id, region: "R", sports: ["kitesurf"] });

beforeEach(async () => {
  store = new Map();
  cookie.value = "";
  fetchMock = vi.fn().mockResolvedValue(json({ items: [] }));
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal("window", { dispatchEvent: vi.fn(), addEventListener: vi.fn(), location: { pathname: "/" } });
  vi.stubGlobal("document", { get cookie() { return cookie.value; } });
  vi.stubGlobal("navigator", { userAgent: "Chrome/143.0 Safari/537.36", maxTouchPoints: 0 });
  vi.resetModules();
  account = await import("../account");
  await account.fetchSession(); // no session cookie: a guest
});
afterEach(() => vi.unstubAllGlobals());

const signIn = async (merge: () => Response) => {
  cookie.value = "swd_csrf=token";
  fetchMock.mockImplementation(async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("/account/me")) return json({ id: "u", email: "a@example.com", displayName: "A", preferences: {} });
    if (url.includes("/favorites/merge")) return merge();
    return json({ items: [], lists: [], hasMore: false });
  });
  await account.fetchSession();
};

describe("saving without an account", () => {
  it("keeps spots and lists in the browser and asks no server", async () => {
    await expect(account.toggleFavorite(spot("a"))).resolves.toBe(true);
    const list = await account.createFavoriteList("  Dänemark   2027 ");
    await account.setSpotLists("a", [list.id]);
    expect(stored()).toMatchObject({ spots: [{ id: "a", listIds: [list.id] }], lists: [{ name: "Dänemark 2027" }] });
    await expect(account.createFavoriteList("dänemark 2027")).rejects.toThrow();
    await account.deleteFavoriteList(list.id);
    expect(stored()).toMatchObject({ spots: [{ id: "a", listIds: [] }], lists: [] });
    await expect(account.toggleFavorite(spot("a"))).resolves.toBe(false);
    expect(stored()).toEqual({ spots: [], lists: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("moves everything into the account at sign-in, then empties the browser's copy", async () => {
    await account.toggleFavorite(spot("a"));
    const list = await account.createFavoriteList("Sommer");
    await account.setSpotLists("a", [list.id]);
    const merged = { items: [{ ...spot("a"), addedAt: "x", listIds: ["server"] }], lists: [{ id: "server", name: "Sommer" }] };
    await signIn(() => json(merged));
    const call = fetchMock.mock.calls.find(([url]) => String(url).includes("/favorites/merge"))!;
    expect(JSON.parse(call[1].body)).toMatchObject({ spots: [{ id: "a" }], lists: [{ name: "Sommer", spotIds: ["a"] }] });
    expect(account.getFavoriteLists()).toEqual(merged.lists);
    expect(account.isFavorite("a")).toBe(true);
    expect(stored()).toEqual({ spots: [], lists: [] });
  });

  it("keeps the browser's copy when the server refuses, for the next visit", async () => {
    await account.toggleFavorite(spot("a"));
    await signIn(() => json({ detail: "nope" }, 500));
    expect(stored().spots).toHaveLength(1);
  });
});

describe("signing in", () => {
  it("says so when the browser did not keep the session cookie", async () => {
    fetchMock.mockImplementation(async (input: string | URL | Request) =>
      String(input).includes("/account/login") ? json({ id: "u", preferences: {} }) : json({ detail: "Nicht angemeldet." }, 401));
    await expect(account.login({ email: "a@example.com", password: "x" })).rejects.toThrow();
    expect(fetchMock.mock.calls.map(([url]) => String(url)).some((url) => url.includes("/account/favorites"))).toBe(false);
  });
});
