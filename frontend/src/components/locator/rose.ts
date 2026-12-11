/** The wind and wave rose around the page's own spot (variant A with the
 *  wave as a cone, chosen 2026-12-07; replaces the single slate fan of
 *  2026-12-06). A white circle around the spot; on the side the wind comes
 *  FROM a light-blue window that fills the circle to its edge, and behind it
 *  a paler gust window that reaches past the circle by the gusts' share of
 *  the mean wind. On the side the swell comes from a dark-blue cone of the
 *  same kind. Directions are meteorological "comes from" degrees of the
 *  forecast summary's current hour. The wind sea gets no cone: nothing in the
 *  data says whether it runs in one direction or is choppy, so it is left
 *  out rather than drawn with a direction it may not have. */
export interface LocatorRose {
  /** Wind direction, "comes from", degrees. */
  windDir: number | null;
  /** Mean wind and gusts, any one unit (only their ratio is drawn). */
  wind?: number | null;
  gust?: number | null;
  /** Primary swell direction, "comes from", degrees. */
  swellDir?: number | null;
}

const ROSE_SIZE = 320;
const ROSE_C = ROSE_SIZE / 2;
const ROSE_R = 108;
const ROSE_HALF_DEG = 22;
const SWELL_HALF_DEG = 14;
const GUST_MAX_PX = 48;
const ROSE_WIND = "#7CC8F2";
const ROSE_SWELL = "#1D3F6E";

export const finiteDeg = (deg: number | null | undefined): number | null =>
  deg != null && Number.isFinite(deg) ? ((deg % 360) + 360) % 360 : null;

function rosePoint(r: number, deg: number): string {
  const a = (deg * Math.PI) / 180;
  return `${(ROSE_C + r * Math.sin(a)).toFixed(1)} ${(ROSE_C - r * Math.cos(a)).toFixed(1)}`;
}

function roseCone(deg: number, half: number, r: number): string {
  return `M${ROSE_C} ${ROSE_C} L${rosePoint(r, deg - half)} A${r} ${r} 0 0 1 ${rosePoint(r, deg + half)} Z`;
}

/** How far the gust window reaches past the circle, in px (0 = none). */
export function gustReachPx(wind: number | null | undefined, gust: number | null | undefined): number {
  if (wind == null || gust == null || !Number.isFinite(wind) || !Number.isFinite(gust) || wind <= 0 || gust <= wind) return 0;
  return Math.min(GUST_MAX_PX, (ROSE_R * (gust - wind)) / wind);
}

export function roseSvg(rose: LocatorRose): string {
  const windDir = finiteDeg(rose.windDir);
  const swellDir = finiteDeg(rose.swellDir);
  let body = "";
  if (windDir != null) {
    const reach = gustReachPx(rose.wind, rose.gust);
    if (reach > 0) {
      const r = ROSE_R + reach;
      body +=
        `<path d="${roseCone(windDir, ROSE_HALF_DEG, r)}" fill="${ROSE_WIND}" fill-opacity="0.32"/>` +
        `<path d="M${rosePoint(r, windDir - ROSE_HALF_DEG)} A${r} ${r} 0 0 1 ${rosePoint(r, windDir + ROSE_HALF_DEG)}" fill="none" stroke="${ROSE_WIND}" stroke-width="1.5" stroke-dasharray="4 3"/>`;
    }
    body += `<path data-rose="wind" d="${roseCone(windDir, ROSE_HALF_DEG, ROSE_R)}" fill="${ROSE_WIND}" fill-opacity="0.85"/>`;
  }
  if (swellDir != null) {
    body += `<path data-rose="swell" d="${roseCone(swellDir, SWELL_HALF_DEG, ROSE_R)}" fill="${ROSE_SWELL}" fill-opacity="0.8"/>`;
  }
  body += `<circle cx="${ROSE_C}" cy="${ROSE_C}" r="${ROSE_R}" fill="none" stroke="#FFFFFF" stroke-opacity="0.9" stroke-width="1.5"/>`;
  return `<svg viewBox="0 0 ${ROSE_SIZE} ${ROSE_SIZE}" width="${ROSE_SIZE}" height="${ROSE_SIZE}" aria-hidden="true">${body}</svg>`;
}
