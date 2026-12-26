/** Where the map opens without a shared camera (2026-12-26): the middle of
 *  the spots in the densest 1° cell and its eight neighbours, as [lon, lat]. */
export function densestCenter(spots: ReadonlyArray<{ coords?: [number, number] | null }>): [number, number] | null {
  const cells = new Map<string, number>();
  const cellOf = (lat: number, lon: number) => `${Math.floor(lat)}:${Math.floor(lon)}`;
  for (const spot of spots) if (spot.coords) cells.set(cellOf(spot.coords[0], spot.coords[1]), (cells.get(cellOf(spot.coords[0], spot.coords[1])) ?? 0) + 1);
  let best: { lat: number; lon: number; count: number } | null = null;
  for (const key of cells.keys()) {
    const [lat, lon] = key.split(":").map(Number);
    let count = 0;
    for (let dLat = -1; dLat <= 1; dLat++) for (let dLon = -1; dLon <= 1; dLon++) count += cells.get(`${lat + dLat}:${lon + dLon}`) ?? 0;
    if (!best || count > best.count) best = { lat, lon, count };
  }
  if (!best) return null;
  let sumLat = 0, sumLon = 0, n = 0;
  for (const spot of spots) {
    if (!spot.coords) continue;
    const [lat, lon] = spot.coords;
    if (Math.abs(Math.floor(lat) - best.lat) <= 1 && Math.abs(Math.floor(lon) - best.lon) <= 1) { sumLat += lat; sumLon += lon; n++; }
  }
  return n ? [sumLon / n, sumLat / n] : null;
}
