export const MAX_TRIP_ORDERS = 4;
export const TRIP_COLORS = ["#3268C8", "#A13F78", "#087F6D"] as const;
export const STOP_SECONDS = 120;
export const TARGET_RETURN_SECONDS = 40 * 60;

export function isFeasibleTrip(size: number) { return size >= 1 && size <= MAX_TRIP_ORDERS; }

export type Trip = { stops: number[]; seconds: number; slot: number | null };
type Matrix = readonly (readonly (number | null)[])[];

export function planTrips(matrix: Matrix, fixed: readonly (readonly number[])[], staffedSlots = fixed.length) {
  const reserved = new Set(fixed.flat());
  const pending = new Set(Array.from({ length: matrix.length - 1 }, (_, i) => i + 1).filter(i => !reserved.has(i)));
  const trips: Trip[] = [];
  const unassigned: number[] = [];

  function routeTime(stops: readonly number[]) {
    let seconds = stops.length * STOP_SECONDS;
    let previous = 0;
    for (const next of [...stops, 0]) {
      const leg = matrix[previous]?.[next];
      if (leg === null || leg === undefined || !Number.isFinite(leg) || leg < 0) return Infinity;
      seconds += leg;
      previous = next;
    }
    return seconds;
  }

  function choose(prefix: number[], slot: number | null): Trip {
    const initial = routeTime(prefix);
    let best = { stops: prefix, seconds: initial, slot };
    const candidates = [...pending]
      .filter(stop => Number.isFinite(routeTime([stop])))
      .sort((a, b) => Math.min(...prefix.map(p => matrix[p]?.[a] ?? Infinity)) - Math.min(...prefix.map(p => matrix[p]?.[b] ?? Infinity)))
      .slice(0, 10);
    let bestCost = Infinity;

    function compare(stops: number[], available: number[], soloSeconds: number) {
      const seconds = routeTime(stops);
      if (!Number.isFinite(seconds) || seconds > TARGET_RETURN_SECONDS) return;
      const additional = stops.length - prefix.length;
      if (additional > 0 && seconds - initial < soloSeconds) {
        // Favor savings against separate trips without sending a rider out
        // indefinitely. The first stop or existing sequence stays prioritized.
        const cost = (seconds - initial - soloSeconds) / additional;
        if (cost < bestCost || (cost === bestCost && stops.length > best.stops.length)) {
          bestCost = cost;
          best = { stops, seconds, slot };
        }
      }
      if (stops.length >= MAX_TRIP_ORDERS) return;
      for (const next of available) compare([...stops, next], available.filter(p => p !== next), soloSeconds + routeTime([next]));
    }
    if (prefix.length < MAX_TRIP_ORDERS) compare(prefix, candidates, 0);
    return best;
  }

  for (const [slot, prefix] of fixed.entries()) {
    if (!prefix.length) continue;
    const trip = choose([...prefix], slot);
    if (!Number.isFinite(trip.seconds)) throw new Error("No se pudo conservar el recorrido de una vuelta ya asignada.");
    trip.stops.forEach(stop => pending.delete(stop));
    trips.push(trip);
  }

  const freeSlots = Array.from({ length: staffedSlots }, (_, i) => i).filter(i => !fixed[i]?.length);
  while (pending.size) {
    const oldest = pending.values().next().value!;
    pending.delete(oldest);
    const trip = choose([oldest], freeSlots[0] ?? null);
    if (!Number.isFinite(trip.seconds)) { unassigned.push(oldest); continue; }
    freeSlots.shift();
    trip.stops.forEach(stop => pending.delete(stop));
    trips.push(trip);
  }
  return { trips, unassigned };
}
