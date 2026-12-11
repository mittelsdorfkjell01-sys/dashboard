import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchSession } from "../account";

// Node test environment: the account cache notifies listeners via window events.
beforeEach(() => vi.stubGlobal("window", { dispatchEvent: vi.fn(), location: { pathname: "/" } }));
afterEach(() => vi.unstubAllGlobals());

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

describe("fetchSession", () => {
  it("answers a guest without asking the server", async () => {
    vi.stubGlobal("document", { cookie: "" });
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchSession()).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still treats an expired session (401) as signed out", async () => {
    vi.stubGlobal("document", { cookie: "swd_csrf=stale" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ detail: "Not authenticated" }, 401)));

    await expect(fetchSession()).resolves.toBeNull();
  });

  it("does not swallow other failures", async () => {
    vi.stubGlobal("document", { cookie: "swd_csrf=token" });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(json({ detail: "boom" }, 500)));

    await expect(fetchSession()).rejects.toBeTruthy();
  });
});
