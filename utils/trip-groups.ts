export const MIN_TRIP_ORDERS = 3;
export const MAX_TRIP_ORDERS = 4;
export const TRIP_COLORS = ["#3268C8", "#A13F78", "#087F6D"] as const;

/** Complete existing trips first, then fit as many ready orders as possible in 3–4 stop trips. */
export function tripSizes(orderCount: number, fixedCounts: readonly number[]): number[] {
  let best = [...fixedCounts];
  let bestScore = [-Infinity, -Infinity, -Infinity];
  function visit(index: number, sizes: number[]) {
    if (index < fixedCounts.length) {
      const fixed = fixedCounts[index];
      const choices = fixed > MAX_TRIP_ORDERS ? [fixed]
        : [...new Set([MAX_TRIP_ORDERS, MIN_TRIP_ORDERS, fixed])].filter((n) => n >= fixed);
      for (const count of choices) visit(index + 1, [...sizes, count]);
      return;
    }
    const total = sizes.reduce((sum, n) => sum + n, 0);
    if (total > orderCount) return;
    const incomplete = sizes.filter((n) => n > 0 && n < MIN_TRIP_ORDERS).length;
    const score = [-incomplete, total, -sizes.filter(Boolean).length];
    const better = score.some((value, i) => value !== bestScore[i] && score.slice(0, i).every((v, j) => v === bestScore[j]) && value > bestScore[i]);
    if (better) { best = sizes; bestScore = score; }
  }
  visit(0, []);
  return best;
}

export function isFeasibleTrip(size: number) { return size >= MIN_TRIP_ORDERS && size <= MAX_TRIP_ORDERS; }
