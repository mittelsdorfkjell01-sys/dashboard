import { afterEach, describe, expect, it, vi } from "vitest";
import { allowsPrefetch } from "../mapPrefetch";

const withConnection = (connection: { saveData?: boolean; effectiveType?: string } | undefined) => vi.stubGlobal("navigator", { connection });

describe("allowsPrefetch (option 15)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fetches ahead on 4G and where the browser says nothing", () => {
    withConnection({ effectiveType: "4g" });
    expect(allowsPrefetch()).toBe(true);
    withConnection(undefined);
    expect(allowsPrefetch()).toBe(true);
  });

  it.each(["slow-2g", "2g", "3g"])("fetches nothing ahead on %s", (effectiveType) => {
    withConnection({ effectiveType });
    expect(allowsPrefetch()).toBe(false);
  });

  it("fetches nothing ahead with Save-Data, even on 4G", () => {
    withConnection({ saveData: true, effectiveType: "4g" });
    expect(allowsPrefetch()).toBe(false);
  });
});
