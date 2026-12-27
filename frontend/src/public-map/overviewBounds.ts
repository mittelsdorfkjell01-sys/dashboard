/** Europe with its islands: the Azores and the Canaries to the Urals' foot. */
const EUROPE = { west: -32, east: 45, south: 26, north: 72 };

/**
 * Where the map opens without a shared camera (2026-12-27, "die Map soll
 * einfach über Europa starten, dass alle Punkte im Feld sind"): the box
 * around every European spot, as [[west, south], [east, north]]. Spots
 * further away do not widen it. Before (2026-12-26) the map opened close in
 * on the densest stretch of coast, which was the Canaries.
 */
export function overviewBounds(spots: ReadonlyArray<{ coords?: [number, number] | null }>): [[number, number], [number, number]] | null {
  let west = Infinity, east = -Infinity, south = Infinity, north = -Infinity;
  for (const spot of spots) {
    if (!spot.coords) continue;
    const [lat, lon] = spot.coords;
    if (lon < EUROPE.west || lon > EUROPE.east || lat < EUROPE.south || lat > EUROPE.north) continue;
    west = Math.min(west, lon); east = Math.max(east, lon);
    south = Math.min(south, lat); north = Math.max(north, lat);
  }
  return west <= east ? [[west, south], [east, north]] : null;
}
