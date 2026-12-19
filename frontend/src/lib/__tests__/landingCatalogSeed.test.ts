import { describe, expect, it, vi } from "vitest";
import { isLandingCatalogSeed, landingCatalogHref, startLandingCatalogSeed } from "../landingCatalogSeed";

const body = { spots: [{ id: "a", slug: "a" }], total: 1, version: "v1", page_size: 24, origins_mixed: false };

function fakeDoc(content: string | null) {
  return {
    querySelector: () => (content === null ? null : { getAttribute: () => content }),
  } as unknown as Document;
}

function fakeWindow(content: string | null) {
  return { document: fakeDoc(content) } as unknown as Window;
}

describe("landingCatalogSeed", () => {
  it("accepts only the build's own catalogue path", () => {
    expect(landingCatalogHref(fakeDoc("/landing-catalog/abc123.json"))).toBe("/landing-catalog/abc123.json");
    expect(landingCatalogHref(fakeDoc("https://evil.example/landing-catalog/a.json"))).toBeNull();
    expect(landingCatalogHref(fakeDoc("/landing-catalog/../api/x.json"))).toBeNull();
    expect(landingCatalogHref(fakeDoc(null))).toBeNull();
  });

  it("checks the catalogue shape", () => {
    expect(isLandingCatalogSeed(body)).toBe(true);
    expect(isLandingCatalogSeed({ ...body, spots: [] })).toBe(false);
    expect(isLandingCatalogSeed({ spots: [{}] })).toBe(false);
    expect(isLandingCatalogSeed(null)).toBe(false);
  });

  it("downloads once and resolves a bad file to undefined", async () => {
    const win = fakeWindow("/landing-catalog/abc123.json");
    const load = vi.fn(async () => new Response(JSON.stringify(body)));
    const first = startLandingCatalogSeed(win, load as unknown as typeof fetch);
    expect(startLandingCatalogSeed(win, load as unknown as typeof fetch)).toBe(first);
    await expect(first).resolves.toEqual(body);
    expect(load).toHaveBeenCalledTimes(1);

    const broken = vi.fn(async () => new Response("nope", { status: 500 }));
    await expect(
      startLandingCatalogSeed(fakeWindow("/landing-catalog/x.json"), broken as unknown as typeof fetch),
    ).resolves.toBeUndefined();
    const offline = vi.fn(async () => { throw new TypeError("offline"); });
    await expect(
      startLandingCatalogSeed(fakeWindow("/landing-catalog/y.json"), offline as unknown as typeof fetch),
    ).resolves.toBeUndefined();
  });

  it("does nothing without a meta", () => {
    const load = vi.fn();
    expect(startLandingCatalogSeed(fakeWindow(null), load as unknown as typeof fetch)).toBeUndefined();
    expect(load).not.toHaveBeenCalled();
  });
});
