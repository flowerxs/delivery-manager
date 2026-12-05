import { createClient } from "../../../../utils/supabase/server";
import { withDelysoftNumbers } from "../../../../utils/order-numbers";
import { SUPABASE_JWKS } from "../../../../utils/supabase/jwks";
import { planningCourierSlots } from "../../../../utils/planning-couriers";
import { MAX_TRIP_ORDERS, TRIP_COLORS, isFeasibleTrip, tripSizes } from "../../../../utils/trip-groups";
import { compareOrderAge as porAntiguedad } from "../../../../utils/order-age";

const BASE_MISUSHI_MVD = { latitude: -34.914198, longitude: -56.1589803 };
const MAX_COURIERS = 3;
const MAX_PLANNING_ORDERS = 40;
const MAX_RECOMMENDATIONS = 5;
const ORS_API_BASE = "https://api.heigit.org";
const COMMON_COURIER_SKILL = 700;

type Pedido = {
  id: string;
  order_number: number;
  customer_name: string;
  delivery_address: string;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
  zone: string;
  created_at?: string;
};
type PedidoConCoordenadas = Pedido & {
  delivery_latitude: number;
  delivery_longitude: number;
};
type Punto = { id: string; latitude: number; longitude: number };
type VueltaEnLocal = { id: string; courier_id: string; status: string; route_orders: Array<{ stop_number: number; orders: Pedido | null }> };
type OrsStep = { type?: string; id?: number };
type OrsOptimization = {
  routes?: Array<{ vehicle?: number; steps?: OrsStep[] }>;
  unassigned?: Array<{ id?: number; type?: string }>;
  error?: string;
  message?: string;
};
type OrsDirections = {
  features?: Array<{
    geometry?: { coordinates?: Array<[number, number]> };
    properties?: { summary?: { distance?: number; duration?: number } };
  }>;
  error?: { message?: string };
  message?: string;
};

function distanciaAproximada(a: Punto, b: Punto) {
  const radians = (value: number) => value * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const lat1 = radians(a.latitude);
  const lat2 = radians(b.latitude);
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(h));
}

async function leerRespuesta<T>(response: Response, proveedor: string): Promise<T> {
  const payload = await response.json() as T & { error?: { message?: string } | string; message?: string };
  if (!response.ok) {
    const error = typeof payload.error === "string" ? payload.error : payload.error?.message;
    throw new Error(error || payload.message || `${proveedor} no pudo calcular la vuelta.`);
  }
  return payload;
}

async function optimizarOrden(
  pedidos: PedidoConCoordenadas[],
  courierIds: Array<string | null>,
  apiKey: string,
  fixedOrders: Map<string, string>,
  capacities: number[],
) {
  const assignments = courierIds.map((courierId, index) => ({
    courierId,
    vehicleId: index + 1,
    orders: [] as PedidoConCoordenadas[],
  }));
  if (!pedidos.length || capacities.every((n) => n === 0)) return { assignments, unassigned: [...pedidos] };

  const response = await fetch(`${ORS_API_BASE}/vroom/v0`, {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      vehicles: courierIds.map((_, index) => ({
        id: index + 1,
        profile: "driving-car",
        start: [BASE_MISUSHI_MVD.longitude, BASE_MISUSHI_MVD.latitude],
        end: [BASE_MISUSHI_MVD.longitude, BASE_MISUSHI_MVD.latitude],
        skills: [COMMON_COURIER_SKILL, index + 1],
        capacity: [capacities[index]],
      })).filter((_, index) => capacities[index] > 0),
      jobs: pedidos.map((pedido, index) => ({
        id: index + 1,
        location: [pedido.delivery_longitude, pedido.delivery_latitude],
        delivery: [1],
        priority: fixedOrders.has(pedido.id) ? 100 : Math.max(1, 99 - index),
        // Already assigned stops remain with their actual courier. New stops are flexible.
        skills: [COMMON_COURIER_SKILL, ...(fixedOrders.has(pedido.id) ? [courierIds.indexOf(fixedOrders.get(pedido.id)!) + 1] : [])],
      })),
    }),
    signal: AbortSignal.timeout(30000),
    cache: "no-store",
  });
  const payload = await leerRespuesta<OrsOptimization>(response, "OpenRouteService");
  let assignedCount = 0;
  for (const route of payload.routes ?? []) {
    const assignment = assignments.find((item) => item.vehicleId === route.vehicle);
    if (!assignment) continue;
    assignment.orders = (route.steps ?? [])
      .filter((step) => step.type === "job" && Number.isInteger(step.id))
      .map((step) => pedidos[(step.id as number) - 1])
      .filter((pedido): pedido is PedidoConCoordenadas => Boolean(pedido));
    assignedCount += assignment.orders.length;
  }

  const unassigned = (payload.unassigned ?? [])
    .map((job) => Number.isInteger(job.id) ? pedidos[(job.id as number) - 1] : undefined)
    .filter((pedido): pedido is PedidoConCoordenadas => Boolean(pedido));
  if (assignedCount + unassigned.length !== pedidos.length) {
    throw new Error("OpenRouteService no pudo incluir todos los pedidos en la vuelta.");
  }
  const seen = new Set<string>();
  for (const assignment of assignments) {
    if (assignment.orders.length > capacities[assignment.vehicleId - 1]) throw new Error("El motor devolvió una vuelta por encima de su capacidad.");
    for (const order of assignment.orders) {
      if (seen.has(order.id)) throw new Error("El motor repitió un pedido.");
      if (fixedOrders.has(order.id) && fixedOrders.get(order.id) !== assignment.courierId) throw new Error("El motor intentó cambiar el cadete de un pedido asignado.");
      seen.add(order.id);
    }
    if (assignment.orders.length > 0 && assignment.orders.length < 3 && !assignment.orders.some((o) => fixedOrders.has(o.id))) {
      unassigned.push(...assignment.orders); assignment.orders = [];
    }
  }
  const represented = [...assignments.flatMap((a) => a.orders), ...unassigned];
  if (represented.length !== pedidos.length || new Set(represented.map((o) => o.id)).size !== pedidos.length) throw new Error("El motor repitió o perdió un pedido.");
  if (unassigned.some((order) => fixedOrders.has(order.id))) throw new Error("No se pudo conservar un pedido ya asignado en su vuelta.");
  return { assignments, unassigned };
}

async function calcularVuelta(pedidos: PedidoConCoordenadas[], apiKey: string) {
  if (!pedidos.length) {
    return {
      distanceMeters: 0,
      durationSeconds: 0,
      polyline: [BASE_MISUSHI_MVD, BASE_MISUSHI_MVD],
    };
  }
  const coordinates: Array<[number, number]> = [
    [BASE_MISUSHI_MVD.longitude, BASE_MISUSHI_MVD.latitude],
    ...pedidos.map((pedido) => [pedido.delivery_longitude, pedido.delivery_latitude] as [number, number]),
    [BASE_MISUSHI_MVD.longitude, BASE_MISUSHI_MVD.latitude],
  ];
  const response = await fetch(`${ORS_API_BASE}/openrouteservice/v2/directions/driving-car/geojson`, {
    method: "POST",
    headers: {
      Authorization: apiKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ coordinates, instructions: false, preference: "fastest" }),
    signal: AbortSignal.timeout(30000),
    cache: "no-store",
  });
  const payload = await leerRespuesta<OrsDirections>(response, "OpenRouteService");
  const feature = payload.features?.[0];
  const summary = feature?.properties?.summary;
  if (!feature || !summary) throw new Error(payload.error?.message || payload.message || "OpenRouteService no devolvió el recorrido.");

  return {
    distanceMeters: summary.distance ?? 0,
    durationSeconds: summary.duration ?? 0,
    polyline: (feature.geometry?.coordinates ?? []).map(([longitude, latitude]) => ({ latitude, longitude })),
  };
}

async function proponerVueltas(
  pedidos: PedidoConCoordenadas[],
  courierIds: Array<string | null>,
  courierNames: Map<string, string>,
  apiKey: string,
  fixedOrders: Map<string, string>,
) {
  const fixedCounts = courierIds.map((id) => pedidos.filter((p) => fixedOrders.has(p.id) && fixedOrders.get(p.id) === id).length);
  const capacities = tripSizes(pedidos.length, fixedCounts);
  // Custody is preserved. Fill the remaining capacity with the oldest ready orders
  // BEFORE optimizing geography: a closer new order cannot displace an older one.
  const ordered = [...pedidos].sort(porAntiguedad);
  const fixed = ordered.filter((p) => fixedOrders.has(p.id));
  const free = Math.max(0, capacities.reduce((sum, count) => sum + count, 0) - fixed.length);
  const selected = [...fixed, ...ordered.filter((p) => !fixedOrders.has(p.id)).slice(0, free)].sort(porAntiguedad);
  const selectedIds = new Set(selected.map((p) => p.id));
  const waiting = ordered.filter((p) => !selectedIds.has(p.id));
  const optimized = await optimizarOrden(selected, courierIds, apiKey, fixedOrders, capacities);
  if (optimized.unassigned.length) {
    throw new Error(`No se pudo incluir el pedido prioritario #${optimized.unassigned[0].order_number}. Revisá su dirección o armá la vuelta manualmente; no se lo reemplazó por uno más nuevo.`);
  }
  const assignments = [...optimized.assignments].sort((a, b) => {
    const oldestA = [...a.orders].sort(porAntiguedad)[0];
    const oldestB = [...b.orders].sort(porAntiguedad)[0];
    return oldestA && oldestB ? porAntiguedad(oldestA, oldestB) : oldestA ? -1 : oldestB ? 1 : 0;
  });
  const nonempty = assignments.filter((assignment) => assignment.orders.length > 0);
  const visibleAssignments = nonempty.length ? nonempty : assignments.slice(0, 1);
  const routes = await Promise.all(visibleAssignments.map(async (assignment, index) => ({
    courierId: assignment.courierId,
    courierName: assignment.courierId ? courierNames.get(assignment.courierId) ?? "Cadete" : "Sin asignar",
    stops: assignment.orders,
    label: `Vuelta ${index + 1}`,
    color: TRIP_COLORS[index % TRIP_COLORS.length],
    feasible: isFeasibleTrip(assignment.orders.length),
    existingOrderIds: assignment.orders.filter((p) => fixedOrders.has(p.id)).map((p) => p.id),
    ...await calcularVuelta(assignment.orders, apiKey),
  })));
  return { routes, unassigned: waiting };
}

function conCoordenadas(pedido: Pedido): pedido is PedidoConCoordenadas {
  return Number.isFinite(pedido.delivery_latitude) && Number.isFinite(pedido.delivery_longitude);
}

export async function POST(request: Request) {
  const accessToken = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  const supabase = await createClient(accessToken);
  const { data: auth, error: authError } = await supabase.auth.getClaims(accessToken, {
    jwks: SUPABASE_JWKS,
  });
  const userId = auth?.claims?.sub;
  if (typeof userId !== "string") {
    const error = process.env.NODE_ENV === "development"
      ? accessToken
        ? `Supabase no aceptó el token de sesión enviado por el navegador: ${authError?.message ?? "sin detalle"}`
        : "El navegador no envió un token de sesión al servidor."
      : "Iniciá sesión para optimizar la vuelta.";
    return Response.json({ error }, { status: 401 });
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", userId)
    .maybeSingle();
  if (profile?.role !== "admin" && profile?.role !== "operations") {
    return Response.json({ error: "Solo operaciones puede optimizar vueltas." }, { status: 403 });
  }

  let requestBody: { courierIds?: unknown };
  try {
    requestBody = await request.json() as { courierIds?: unknown };
  } catch {
    return Response.json({ error: "No se pudo leer la propuesta solicitada." }, { status: 400 });
  }
  const courierNames = new Map<string, string>();
  const requestedCourierIds = requestBody.courierIds;
  if (
    !Array.isArray(requestedCourierIds)
    || requestedCourierIds.length > MAX_COURIERS
    || requestedCourierIds.some((id) => typeof id !== "string")
    || new Set(requestedCourierIds).size !== requestedCourierIds.length
  ) {
    return Response.json(
      { error: "La selección de cadetes no es válida." },
      { status: 422 },
    );
  }

  const candidateCourierIds = requestedCourierIds as string[];
  const fields = "*";
  const [courierResult, activeRoutesResult, presenceResult] = candidateCourierIds.length ? await Promise.all([
    supabase.from("profiles").select("id, full_name").eq("role", "courier").in("id", candidateCourierIds),
    supabase.from("delivery_routes").select(`id, courier_id, status, route_orders(stop_number, orders(${fields}))`).in("courier_id", candidateCourierIds).in("status", ["assigned", "on_route"]),
    supabase.from("courier_shifts").select("courier_id").in("courier_id", candidateCourierIds).is("ended_at", null).eq("is_available", true),
  ]) : [{ data: [], error: null }, { data: [], error: null }, { data: [], error: null }];
  if (courierResult.error || activeRoutesResult.error || presenceResult.error) {
    return Response.json({ error: "No se pudo verificar qué cadetes están disponibles." }, { status: 503 });
  }
  const activeRoutes = (activeRoutesResult.data ?? []) as unknown as VueltaEnLocal[];
  const busyCourierIds = new Set(activeRoutes.filter((route) => route.status === "on_route").map((route) => route.courier_id));
  const presentCourierIds = new Set((presenceResult.data ?? []).map((s) => s.courier_id));
  const availableCouriers = (courierResult.data ?? [])
    .filter((courier) => candidateCourierIds.includes(courier.id) && presentCourierIds.has(courier.id) && !busyCourierIds.has(courier.id))
    .sort((a, b) => candidateCourierIds.indexOf(a.id) - candidateCourierIds.indexOf(b.id));
  const courierIds = planningCourierSlots(availableCouriers.map((courier) => courier.id));
  availableCouriers.forEach((courier) => courierNames.set(courier.id, courier.full_name || "Cadete"));
  const fixedOrders = new Map<string, string>();
  const assignedOrders: Pedido[] = [];
  for (const route of activeRoutes) {
    if (route.status !== "assigned" || !courierIds.includes(route.courier_id)) continue;
    for (const stop of route.route_orders ?? []) {
      if (!stop.orders || (stop.orders as Pedido & { status?: string }).status === "delivered") continue;
      fixedOrders.set(stop.orders.id, route.courier_id);
      assignedOrders.push(withDelysoftNumbers(stop.orders));
    }
  }

  const apiKey = process.env.OPENROUTESERVICE_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "Falta configurar OPENROUTESERVICE_API_KEY para calcular los recorridos." },
      { status: 503 },
    );
  }

  const [readyResult, unreadyResult] = await Promise.all([
    supabase.from("orders").select(fields).eq("status", "ready").eq("fulfillment_type", "delivery").is("deleted_at", null).order("created_at", { ascending: true }),
    // Recommend orders that are in the kitchen queue or already being prepared.
    supabase.from("orders").select(fields).in("status", ["pending", "preparing"]).eq("fulfillment_type", "delivery").is("deleted_at", null).order("created_at", { ascending: true }),
  ]);
  const databaseError = readyResult.error ?? unreadyResult.error;
  if (databaseError) {
    return Response.json(
      { error: "No se pudieron cargar los pedidos. Aplicá la migración de coordenadas y volvé a intentar." },
      { status: 503 },
    );
  }

  const ready = withDelysoftNumbers((readyResult.data ?? []) as Pedido[]);
  const unready = withDelysoftNumbers((unreadyResult.data ?? []) as Pedido[]);
  const planningOrders = [...new Map([...assignedOrders, ...ready].map((order) => [order.id, order])).values()];
  const missing = planningOrders.filter((pedido) => !conCoordenadas(pedido));
  if (missing.some((pedido) => fixedOrders.has(pedido.id))) {
    return Response.json(
      {
        error: "Hay pedidos ya asignados sin coordenadas exactas. Revisá esas direcciones antes de optimizar su vuelta.",
        missingOrderNumbers: missing.map((pedido) => pedido.order_number),
      },
      { status: 409 },
    );
  }
  const allPlanningOrders = planningOrders.filter(conCoordenadas);
  // Recommend a workable batch instead of refusing to plan a larger queue.
  // Existing assignments come first and are never silently dropped.
  const batchSize = Math.max(MAX_PLANNING_ORDERS, assignedOrders.length);
  const fixedPlanning = allPlanningOrders.filter((p) => fixedOrders.has(p.id));
  const waitingPlanning = allPlanningOrders.filter((p) => !fixedOrders.has(p.id)).sort(porAntiguedad);
  const freeInBatch = Math.max(0, batchSize - fixedPlanning.length);
  const readyWithCoordinates = [...fixedPlanning, ...waitingPlanning.slice(0, freeInBatch)];
  const deferredOrders = waitingPlanning.slice(freeInBatch);

  try {
    const basePlan = await proponerVueltas(readyWithCoordinates, courierIds, courierNames, apiKey, fixedOrders);
    const baseRoutes = basePlan.routes;
    const totalDuration = (routes: typeof baseRoutes) => routes.reduce((total, route) => total + route.durationSeconds, 0);
    const totalDistance = (routes: typeof baseRoutes) => routes.reduce((total, route) => total + route.distanceMeters, 0);

    const readyPoints = readyWithCoordinates.map((pedido) => ({
      id: pedido.id,
      latitude: pedido.delivery_latitude,
      longitude: pedido.delivery_longitude,
    }));
    const unreadyWithCoordinates = unready.filter(conCoordenadas);
    const originPoint: Punto = { id: "misushi", ...BASE_MISUSHI_MVD };
    const candidates = unreadyWithCoordinates
      .map((pedido) => ({
        pedido,
        proximity: Math.min(...(readyPoints.length > 0 ? readyPoints : [originPoint]).map((point) =>
          distanciaAproximada(
            { id: pedido.id, latitude: pedido.delivery_latitude, longitude: pedido.delivery_longitude },
            point,
          ),
        )),
      }))
      .sort((a, b) => a.proximity - b.proximity)
      .slice(0, MAX_RECOMMENDATIONS);

    const evaluatedRecommendations = readyWithCoordinates.length >= courierIds.length * MAX_TRIP_ORDERS ? [] : await Promise.all(
      candidates.map(async ({ pedido }) => {
        try {
          const candidatePlan = await proponerVueltas([...readyWithCoordinates, pedido], courierIds, courierNames, apiKey, fixedOrders);
          const candidateRoutes = candidatePlan.routes;
          const assignedRoute = candidateRoutes.find((route) => route.stops.some((stop) => stop.id === pedido.id));
          if (!assignedRoute) return null;
          return {
            order: pedido,
            recommendedCourierId: assignedRoute.courierId,
            recommendedCourierName: assignedRoute.courierId ? assignedRoute.courierName : null,
            additionalSeconds: Math.max(0, totalDuration(candidateRoutes) - totalDuration(baseRoutes)),
            additionalMeters: Math.max(0, totalDistance(candidateRoutes) - totalDistance(baseRoutes)),
          };
        } catch {
          return null;
        }
      }),
    );
    const recommendations = evaluatedRecommendations.filter((item): item is NonNullable<typeof item> => item !== null);
    recommendations.sort((a, b) => a.additionalSeconds - b.additionalSeconds);

    return Response.json(
      {
        routes: baseRoutes,
        planningOnly: availableCouriers.length === 0,
        unassigned: [...basePlan.unassigned, ...deferredOrders, ...missing].sort(porAntiguedad),
        readyWithoutCoordinates: missing.length,
        recommendations,
        unreadyWithoutCoordinates: unready.length - unreadyWithCoordinates.length,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    return Response.json(
      { error: message || "OpenRouteService no pudo calcular la vuelta. Revisá la clave y el acceso a sus servicios." },
      { status: 502 },
    );
  }
}
