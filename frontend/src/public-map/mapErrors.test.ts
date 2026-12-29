import i18next from "i18next";
import { afterAll, describe, expect, it, vi } from "vitest";
import { MAP_ERROR_KINDS, mapErrorText, reportMapError } from "./mapErrors";

// Words that only a developer understands (option 5): none may reach the page.
const TECHNICAL = /webgl|error|exception|undefined|null|fetch|http|stack|context|shader|\bat \w+ \(/i;

describe("map error sentences", () => {
  afterAll(() => i18next.changeLanguage("de"));

  for (const language of ["de", "en"]) {
    it(`are plain sentences in ${language}`, async () => {
      await i18next.changeLanguage(language);
      for (const kind of MAP_ERROR_KINDS) {
        const text = mapErrorText(kind);
        expect(text).not.toMatch(/^map\./); // a missing key would show itself
        expect(text).not.toMatch(TECHNICAL);
        expect(text.endsWith(".")).toBe(true);
      }
    });
  }

  it("keeps the technical cause off the page", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const text = reportMapError("webgl", new Error("WebGL2RenderingContext: CONTEXT_LOST_WEBGL at Painter (painter.ts:12)"));
    expect(text).not.toContain("CONTEXT_LOST");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});
