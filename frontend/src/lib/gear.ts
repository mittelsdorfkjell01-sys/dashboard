// The kinds of gear, which sport they belong to, and how their size is given.
// The server checks the same rules (app/account/rider.py GEAR_KIND_SPORTS).

import type { GearItem, GearKind, SportKey } from "./account";

/** What the first question offers: a sport, or gear that belongs to none. */
export type GearArea = SportKey | "body";

export const AREA_KINDS: Record<GearArea, readonly GearKind[]> = {
  kitesurf: ["kite", "bar", "board", "foil"],
  wing: ["wing", "board", "foil"],
  windsurf: ["sail", "board", "mast", "boom", "fin", "foil"],
  surf: ["surfboard", "fin"],
  body: ["harness", "wetsuit", "helmet", "vest", "shoes", "other"],
};

/** The order of the groups on the page. */
export const KIND_ORDER: readonly GearKind[] = [
  "kite", "wing", "sail", "windsurf", "board", "kiteboard", "surfboard", "foil", "foil_component",
  "bar", "mast", "boom", "fin", "harness", "wetsuit", "helmet", "vest", "shoes", "other",
];

const BODY = new Set<GearKind>(AREA_KINDS.body);
export const isBodyKind = (kind: GearKind) => BODY.has(kind);

/** Boards and foils often serve several sports. */
export const isShared = (kind: GearKind) => kind === "board" || kind === "foil";
export const SHARED_SPORTS: readonly SportKey[] = ["kitesurf", "wing", "windsurf"];

/** An area in m², stored as a number; every other size is text. */
export const hasArea = (kind: GearKind) => kind === "kite" || kind === "wing" || kind === "sail";

/** The catalogue category behind a kind, or null where it has none. */
export function catalogCategory(kind: GearKind, area: GearArea): string | null {
  if (kind === "board") return area === "kitesurf" ? "kiteboard" : area === "windsurf" ? "windsurf_board" : null;
  if (kind === "sail") return "windsurf_sail";
  return ["kite", "bar", "wing", "foil", "surfboard", "harness", "wetsuit"].includes(kind) ? kind : null;
}

/** "9,5" and "9.5" both count; null when it is no size. */
export function parseArea(value: string): number | null {
  const size = Number(value.trim().replace(",", "."));
  return value.trim() !== "" && Number.isFinite(size) && size > 0 && size <= 100 ? size : null;
}

/** Brand and model, from the catalogue or typed in; empty when unknown. */
export function gearName(item: Pick<GearItem, "catalogItem" | "brandText" | "modelText">): string {
  if (item.catalogItem) return `${item.catalogItem.brand.name} ${item.catalogItem.name}`;
  return [item.brandText, item.modelText].filter(Boolean).join(" ");
}

export function inArea(item: Pick<GearItem, "sports" | "kind">, area: GearArea): boolean {
  return area === "body" ? isBodyKind(item.kind) : item.sports.includes(area);
}
