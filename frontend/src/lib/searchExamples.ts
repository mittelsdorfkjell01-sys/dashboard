import { getRecent } from "./recentSearches";

/**
 * Example search terms: the visitor's recent searches first, then the regions
 * with the most spots. The open search panel and the landing hero's example
 * pills both draw from here, so they always offer the same terms.
 */
export function searchExamples(
  regions: readonly { name: string; spot_count?: number | null }[] | null | undefined,
  count: number,
): string[] {
  const recent = getRecent().map((r) => r.label);
  const regionNames = (regions ?? [])
    .slice()
    .sort((a, b) => (b.spot_count ?? 0) - (a.spot_count ?? 0))
    .map((r) => r.name);
  return [...new Set([...recent, ...regionNames])].slice(0, count);
}
