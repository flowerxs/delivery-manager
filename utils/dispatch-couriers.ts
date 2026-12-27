type Courier = { id: string; full_name: string | null };
type ActiveRoute = { id: string; courier_id: string; status: string; route_orders?: readonly unknown[] };
export type DispatchCourier = Courier & { vuelta?: { id: string; cantidad: number } };

export function couriersForDispatch(couriers: readonly Courier[], availableIds: readonly string[], routes: readonly ActiveRoute[]): DispatchCourier[] {
  const available = new Set(availableIds);
  return couriers.flatMap((courier): DispatchCourier[] => {
    if (!available.has(courier.id)) return [];
    const active = routes.filter((route) => route.courier_id === courier.id && (route.status === "assigned" || route.status === "on_route"));
    if (active.some((route) => route.status === "on_route") || active.length > 1) return [];
    const route = active[0];
    return [{ ...courier, ...(route ? { vuelta: { id: route.id, cantidad: route.route_orders?.length ?? 0 } } : {}) }];
  });
}
