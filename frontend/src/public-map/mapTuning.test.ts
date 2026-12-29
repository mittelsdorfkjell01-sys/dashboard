import { describe, expect, it } from "vitest";
import { TUNING } from "./mapTuning";

// The docs the register points at, read at build time (Vite), keyed by repo path.
const docs = Object.fromEntries(
  Object.entries({
    ...import.meta.glob("../../../docs/*.md", { query: "?raw", import: "default", eager: true }),
    ...import.meta.glob("../../../DESIGN.md", { query: "?raw", import: "default", eager: true }),
  }).map(([path, text]) => [path.replace(/^(\.\.\/)+/, ""), text as string]),
);
const slug = (heading: string) => heading.trim().toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").replace(/\s+/g, "-");

describe("map tuning register (option 45)", () => {
  for (const [key, entry] of Object.entries(TUNING)) {
    it(`${key} carries a decision date and a doc that exists`, () => {
      expect(entry.decided).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(Date.parse(entry.decided))).toBe(false);
      const [path, anchor] = entry.doc.split("#");
      const text = docs[path];
      expect(text, entry.doc).toBeTypeOf("string");
      if (anchor) {
        const headings = text.split("\n").filter((line) => /^#{1,6} /.test(line)).map((line) => slug(line.replace(/^#+ /, "")));
        expect(headings, entry.doc).toContain(anchor);
      }
    });
  }
});
