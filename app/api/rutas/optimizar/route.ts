import { createClient } from "../../../../utils/supabase/server";
import { SUPABASE_JWKS } from "../../../../utils/supabase/jwks";

const BASE_MISUSHI_MVD = { latitude: -34.914198, longitude: -56.1589803 };
const MIN_COURIERS = 3;
const MAX_COURIERS = 3;
const MAX_STOPS_PER_COURIER = 25;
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
};
type PedidoConCoordenadas = Pedido & {
  delivery_latitude: number;
  delivery_longitude: number;
};
type Punto = { id: string; latitude: number; longitude: number };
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
  courierIds: string[],
  apiKey: string,
) {
  const assignments = courierIds.map((courierId, index) => ({
    courierId,
    vehicleId: index + 1,
    orders: [] as PedidoConCoordenadas[],
  }));
  if (!pedidos.length) return { assignments, unassigned: [] as PedidoConCoordenadas[] };

  // When there are at least three ready orders, reserve one geographically
  // spread seed order for each courier. Remaining orders stay flexible for VROOM.
  const seedOrderIndexes: number[] = [];
  if (pedidos.length >= courierIds.length) {
    while (seedOrderIndexes.length < courierIds.length) {
      let bestIndex = -1;
      let bestDistance = -1;
      pedidos.forEach((pedido, index) => {
        if (seedOrderIndexes.includes(index)) return;
        const candidate = { id: pedido.id, latitude: pedido.delivery_latitude, longitude: pedido.delivery_longitude };
        const distance = seedOrderIndexes.length === 0
          ? distanciaAproximada(candidate, { id: "misushi", ...BASE_MISUSHI_MVD })
          : Math.min(...seedOrderIndexes.map((seedIndex) => distanciaAproximada(candidate, {
            id: pedidos[seedIndex].id,
            latitude: pedidos[seedIndex].delivery_latitude,
            longitude: pedidos[seedIndex].delivery_longitude,
          })));
        if (distance > bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      });
      if (bestIndex < 0) break;
      seedOrderIndexes.push(bestIndex);
    }
  }
  const seededVehicleByOrder = new Map(seedOrderIndexes.map((orderIndex, vehicleIndex) => [orderIndex, vehicleIndex + 1]));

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
      })),
      jobs: pedidos.map((pedido, index) => ({
        id: index + 1,
        location: [pedido.delivery_longitude, pedido.delivery_latitude],
        skills: [COMMON_COURIER_SKILL, ...(seededVehicleByOrder.has(index) ? [seededVehicleByOrder.get(index)!] : [])],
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
  courierIds: string[],
  courierNames: Map<string, string>,
  apiKey: string,
) {
  const optimized = await optimizarOrden(pedidos, courierIds, apiKey);
  const routes = await Promise.all(optimized.assignments.map(async (assignment) => ({
    courierId: assignment.courierId,
    courierName: courierNames.get(assignment.courierId) ?? "Cadete",
    stops: assignment.orders,
    ...await calcularVuelta(assignment.orders, apiKey),
  })));
  return { routes, unassigned: optimized.unassigned };
}

function conCoordenadas(pedido: Pedido): pedido is PedidoConCoordenadas {
  return Number.isFinite(pedido.delivery_latitude) && Number.isFinite(pedido.delivery_longitude);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const accessToken = request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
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
    || requestedCourierIds.length < MIN_COURIERS
    || requestedCourierIds.length > MAX_COURIERS
    || requestedCourierIds.some((id) => typeof id !== "string")
    || new Set(requestedCourierIds).size !== requestedCourierIds.length
  ) {
    return Response.json(
      { error: "Para recomendar la distribución hacen falta al menos 3 cadetes disponibles." },
      { status: 422 },
    );
  }

  const candidateCourierIds = requestedCourierIds as string[];
  const [courierResult, activeRoutesResult, presenceResult] = await Promise.all([
    supabase.from("profiles").select("id, full_name").eq("role", "courier").in("id", candidateCourierIds),
    supabase.from("delivery_routes").select("courier_id").in("courier_id", candidateCourierIds).in("status", ["assigned", "on_route"]),
    supabase.from("courier_shifts").select("courier_id").in("courier_id", candidateCourierIds).is("ended_at", null).eq("is_available", true),
  ]);
  if (courierResult.error || activeRoutesResult.error || presenceResult.error) {
    return Response.json({ error: "No se pudo verificar qué cadetes están disponibles." }, { status: 503 });
  }
  const busyCourierIds = new Set((activeRoutesResult.data ?? []).map((route) => route.courier_id));
  const presentCourierIds = new Set((presenceResult.data ?? []).map((s) => s.courier_id));
  const availableCouriers = (courierResult.data ?? [])
    .filter((courier) => candidateCourierIds.includes(courier.id) && presentCourierIds.has(courier.id) && !busyCourierIds.has(courier.id));
  const courierIds = availableCouriers.map((courier) => courier.id);
  availableCouriers.forEach((courier) => courierNames.set(courier.id, courier.full_name || "Cadete"));
  if (courierIds.length < MIN_COURIERS) {
    return Response.json(
      { error: "Se necesitan al menos 3 cadetes sin una vuelta activa para armar la propuesta." },
      { status: 409 },
    );
  }

  const apiKey = process.env.OPENROUTESERVICE_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "Falta configurar OPENROUTESERVICE_API_KEY para calcular los recorridos." },
      { status: 503 },
    );
  }

  const fields = "id, order_number, customer_name, delivery_address, delivery_latitude, delivery_longitude, zone";
  const [readyResult, unreadyResult] = await Promise.all([
    supabase.from("orders").select(fields).eq("status", "ready").order("created_at", { ascending: true }),
    // Recommend orders that are in the kitchen queue or already being prepared.
    supabase.from("orders").select(fields).in("status", ["pending", "preparing"]).order("created_at", { ascending: true }),
  ]);
  const databaseError = readyResult.error ?? unreadyResult.error;
  if (databaseError) {
    return Response.json(
      { error: "No se pudieron cargar los pedidos. Aplicá la migración de coordenadas y volvé a intentar." },
      { status: 503 },
    );
  }

  const ready = (readyResult.data ?? []) as Pedido[];
  const unready = (unreadyResult.data ?? []) as Pedido[];
  const planningOrders = ready;
  const missing = planningOrders.filter((pedido) => !conCoordenadas(pedido));
  if (missing.length > 0) {
    return Response.json(
      {
        error: "Hay pedidos listos sin coordenadas exactas. Volvé a seleccionar sus direcciones antes de optimizar.",
        missingOrderNumbers: missing.map((pedido) => pedido.order_number),
      },
      { status: 409 },
    );
  }
  const readyWithCoordinates = planningOrders.filter(conCoordenadas);
  if (readyWithCoordinates.length > courierIds.length * MAX_STOPS_PER_COURIER) {
    return Response.json(
      { error: `La cantidad de pedidos listos supera la capacidad de ${courierIds.length} cadetes.` },
      { status: 422 },
    );
  }

  try {
    const basePlan = await proponerVueltas(readyWithCoordinates, courierIds, courierNames, apiKey);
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

    const evaluatedRecommendations = readyWithCoordinates.length >= courierIds.length * MAX_STOPS_PER_COURIER ? [] : await Promise.all(
      candidates.map(async ({ pedido }) => {
        try {
          const candidatePlan = await proponerVueltas([...readyWithCoordinates, pedido], courierIds, courierNames, apiKey);
          const candidateRoutes = candidatePlan.routes;
          const assignedRoute = candidateRoutes.find((route) => route.stops.some((stop) => stop.id === pedido.id));
          if (!assignedRoute) return null;
          return {
            order: pedido,
            recommendedCourierId: assignedRoute?.courierId ?? null,
            recommendedCourierName: assignedRoute?.courierName ?? null,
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
        unassigned: basePlan.unassigned,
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
