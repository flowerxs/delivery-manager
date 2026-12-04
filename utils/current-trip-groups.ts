type Stop = { id: string; delivery_latitude?: number | null; delivery_longitude?: number | null };
export type ActiveTripContext = { courierId: string; orderIds: string[] };

/** Kitchen/fee updates must not erase colors. Remove only a trip whose own stops ceased to be valid. */
export function retainCurrentTrips<T extends { courierId: string | null; stops: readonly Stop[] }>(
  trips: readonly T[], ready: readonly Stop[], active: readonly ActiveTripContext[],
): T[] {
  const byId = new Map(ready.map((order) => [order.id, order]));
  return trips.filter((trip) => trip.stops.some((stop) => byId.has(stop.id)) && trip.stops.every((stop) => {
    const current = byId.get(stop.id);
    if (!current) return active.some((route) => route.courierId === trip.courierId && route.orderIds.includes(stop.id));
    return (stop.delivery_latitude === undefined || stop.delivery_latitude === current.delivery_latitude)
      && (stop.delivery_longitude === undefined || stop.delivery_longitude === current.delivery_longitude);
  }));
}
