import surfIconSrc from "../assets/icons/surf.png";
import kiteIconSrc from "../assets/icons/kite.png";
import windsurfIconSrc from "../assets/icons/windsurf.png";
import wingIconSrc from "../assets/icons/wing.png";

/**
 * The map pins, one family for every map (2026-11-28, "J · Ruhiger Punkt,
 * lauter Tippunkt"):
 *  - a spot is a quiet small dot (/map: public-map/spotImages.ts; `.swd-locator-dot` /
 *    `.swd-mark-dot`), editorial with the house mark, community open;
 *  - the chosen spot becomes a slate disc with the white glyph of its sport
 *    (`.swd-mark-selected`);
 *  - a tapped place without a spot is the one loud mark: a slate teardrop pin
 *    that drops in (`.swd-mark-tap`).
 * The styles live in index.css so every map draws the same marks; the map
 * keeps one tone in both themes, so the pins do too.
 */

const SPORT_GLYPH: Record<string, string> = {
  surf: surfIconSrc,
  kitesurf: kiteIconSrc,
  kite: kiteIconSrc,
  windsurf: windsurfIconSrc,
  wing: wingIconSrc,
  foil: wingIconSrc,
};

/** The glyph of a spot's first known sport; surfing when it lists none. */
export function sportGlyphSrc(sports?: readonly string[] | null): string {
  for (const sport of sports ?? []) if (SPORT_GLYPH[sport]) return SPORT_GLYPH[sport];
  return surfIconSrc;
}

/** Visible diameter of the chosen-spot disc, ring included. */
export const SELECTED_MARK_SIZE = 31;

/** The chosen spot, as markup for DOM and Leaflet markers. */
export function selectedSpotHtml(sports?: readonly string[] | null): string {
  return `<span class="swd-mark-selected" aria-hidden="true"><img src="${sportGlyphSrc(sports)}" alt=""></span>`;
}

/** The tapped place: a teardrop whose tip sits on the point. */
export const TAP_PIN_SVG = `<svg viewBox="0 0 24 31" width="30" height="39" aria-hidden="true"><path d="M12 1C6.2 1 1.5 5.4 1.5 11.2 1.5 18.6 12 30 12 30s10.5-11.4 10.5-18.8C22.5 5.4 17.8 1 12 1Z" fill="#2F475A" stroke="#FFFFFF" stroke-width="1.5"/><circle cx="12" cy="11.2" r="4.2" fill="#FFFFFF"/><circle cx="12" cy="11.2" r="1.8" fill="#2F475A"/></svg>`;
export const TAP_PIN_SIZE: [number, number] = [30, 39];

/** The tapped place as markup; the outer box is anchored at the tip. */
export function tapPinHtml(): string {
  return `<span class="swd-mark-tap">${TAP_PIN_SVG}</span>`;
}

/** A plain spot dot for maps without their own dot styles (Leaflet). */
export function spotDotMarkHtml(community = false): string {
  return `<span class="swd-mark-dot${community ? " is-community" : ""}" aria-hidden="true"></span>`;
}
