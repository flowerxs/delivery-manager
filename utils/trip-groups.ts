export const MAX_TRIP_ORDERS = 4;
export const TRIP_COLORS = ["#3268C8", "#A13F78", "#087F6D"] as const;
export const STOP_SECONDS = 120;
export const TARGET_RETURN_SECONDS = 40 * 60;

export function isFeasibleTrip(size: number) { return size >= 1 && size <= MAX_TRIP_ORDERS; }

type Trip = { stops: number[]; seconds: number };

export function planTrips(matrix: readonly (readonly (number | null)[])[], fixed: readonly (readonly number[])[], staffedSlots = fixed.length): Trip[] | null {
  // Index zero is the restaurant. The other positions are the selected orders.
  const size = matrix.length - 1;
  const anchored = new Set(fixed.flat());
  const available = Array.from({ length: size }, (_, i) => i + 1).filter(i => !anchored.has(i));
  const full = (1 << available.length) - 1;
  const slots = fixed.map(prefix => {
    const options = new Map<number, Trip>();
    function visit(mask: number, stops: number[], from: number, elapsed: number) {
      const back = matrix[from]?.[0];
      if (back !== null && back !== undefined && Number.isFinite(back)) {
        const seconds = stops.length ? elapsed + back + stops.length * STOP_SECONDS : 0;
        if (seconds < (options.get(mask)?.seconds ?? Infinity)) options.set(mask, { stops, seconds });
      }
      if (stops.length >= MAX_TRIP_ORDERS) return;
      for (const [i, to] of available.entries()) {
        if (mask & (1 << i)) continue;
        const leg = matrix[from]?.[to];
        if (leg !== null && leg !== undefined && Number.isFinite(leg)) visit(mask | (1 << i), [...stops, to], to, elapsed + leg);
      }
    }
    let elapsed = 0;
    for (const [i, to] of prefix.entries()) {
      const leg = matrix[prefix[i - 1] ?? 0]?.[to];
      if (leg === null || leg === undefined || !Number.isFinite(leg)) return options;
      elapsed += leg;
    }
    visit(0, [...prefix], prefix.at(-1) ?? 0, elapsed);
    return options;
  });

  let best: Trip[] | null = null;
  let bestScore = Infinity;
  let bestWait = Infinity;
  function compare(index: number, remaining: number, trips: Trip[], total: number, longest: number) {
    if (index === slots.length) {
      // Balance total courier time and the longest absence, with an additional
      // cost beyond the operating target. A distant singleton can still be sent.
      if (trips.slice(0, staffedSlots).some(trip => !trip.stops.length) && trips.slice(staffedSlots).some(trip => trip.stops.length)) return;
      const score = total + longest + 2 * Math.max(0, longest - TARGET_RETURN_SECONDS);
      const wait = trips.slice(staffedSlots).flatMap(trip => trip.stops)
        .reduce((sum, position) => sum + size + 1 - position, 0);
      if (!remaining && (score < bestScore || (score === bestScore && wait < bestWait))) {
        best = trips;
        bestScore = score;
        bestWait = wait;
      }
      return;
    }
    const choices = slots[index];
    if (index === slots.length - 1) {
      const trip = choices.get(remaining);
      if (trip) compare(index + 1, 0, [...trips, trip], total + trip.seconds, Math.max(longest, trip.seconds));
      return;
    }
    for (const [mask, trip] of choices) {
      if ((mask & remaining) === mask) compare(index + 1, remaining ^ mask, [...trips, trip], total + trip.seconds, Math.max(longest, trip.seconds));
    }
  }
  compare(0, full, [], 0, 0);
  return best;
}
