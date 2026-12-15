"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ModoServicio from "./ModoServicio";
import DespachoMapa, { type PropuestaMapa } from "./DespachoMapa";
import { createClient } from "../../utils/supabase/client";
import CerrarTurno from "./CerrarTurno";
import CocinaMapa from "./CocinaMapa";
import { useOperationalUpdates } from "../../utils/supabase/live-updates";
import { withDelysoftNumbers } from "../../utils/order-numbers";
import { couriersForDispatch } from "../../utils/dispatch-couriers";
import { MAX_TRIP_ORDERS } from "../../utils/trip-groups";
import { retainCurrentTrips, type ActiveTripContext } from "../../utils/current-trip-groups";

type PedidoDashboard = {
  id: string;
  order_number: number;
  customer_name: string;
  delivery_address: string;
  delivery_latitude: number | null;
  delivery_longitude: number | null;
  zone: string;
  status: string;
};
type CadeteDashboard = { id: string; full_name: string | null };
type RutaDashboard = { id: string; courier_id: string; status: string; route_orders: { order_id: string }[] };
type Recomendacion = {
  order: PedidoDashboard;
  recommendedCourierName: string | null;
  additionalSeconds: number;
  additionalMeters: number;
};
type RespuestaRecomendaciones = {
  stale?: boolean;
  routes?: PropuestaMapa[];
  readyWithoutCoordinates?: number;
  recommendations: Recomendacion[];
  unreadyWithoutCoordinates: number;
  error?: string;
  planningOnly?: boolean;
};



export default function DashboardOperaciones() {
  const [pedidosListos, setPedidosListos] = useState<PedidoDashboard[]>([]);
  const [pedidosCocina, setPedidosCocina] = useState<PedidoDashboard[]>([]);
  const [cadetes, setCadetes] = useState<CadeteDashboard[]>([]);
  const [rutasActivas, setRutasActivas] = useState<RutaDashboard[]>([]);
  const [presentes, setPresentes] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [cargandoRecomendaciones, setCargandoRecomendaciones] = useState(false);
  const [recomendaciones, setRecomendaciones] = useState<RespuestaRecomendaciones | null>(null);
  const [errorRecomendaciones, setErrorRecomendaciones] = useState("");
  const firmaDatos = useRef("");
  const firmaCalculada = useRef("");
  const calculandoRef = useRef(false);
  const contextoPlanRef = useRef<{ ready: PedidoDashboard[]; active: ActiveTripContext[] }>({ ready: [], active: [] });
  const cadetesDespacho = useMemo(() => couriersForDispatch(cadetes, presentes, rutasActivas), [cadetes, presentes, rutasActivas]);

  const cargarDatos = useCallback(async () => {
    const supabase = createClient();
    const [pedidos, cocina, perfiles, rutas, presencia] = await Promise.all([
      supabase.from("orders").select("*").eq("status", "ready").eq("fulfillment_type", "delivery").is("deleted_at", null).order("created_at", { ascending: true }),
      supabase.from("orders").select("*").in("status", ["pending", "preparing"]).eq("fulfillment_type", "delivery").is("deleted_at", null).order("created_at", { ascending: true }),
      supabase.from("profiles").select("id, full_name").eq("role", "courier"),
      supabase.from("delivery_routes").select("id, courier_id, status, route_orders(order_id)").in("status", ["assigned", "on_route"]),
      supabase.from("courier_shifts").select("courier_id").is("ended_at", null).eq("is_available", true),
    ]);
    const cargaError = pedidos.error ?? cocina.error ?? perfiles.error ?? rutas.error ?? presencia.error;
    if (cargaError) {
      setError("No se pudo cargar el resumen. Revisá la conexión e intentá actualizar.");
      setCargando(false);
      return false;
    }
    const listos = withDelysoftNumbers((pedidos.data ?? []) as PedidoDashboard[]);
    const activas = (rutas.data ?? []) as RutaDashboard[];
    const active = activas.filter((route) => route.status === "assigned").map((route) => ({ courierId: route.courier_id, orderIds: route.route_orders.map((o) => o.order_id) }));
    contextoPlanRef.current = { ready: listos, active };
    setPedidosListos(listos);
    setPedidosCocina(withDelysoftNumbers((cocina.data ?? []) as PedidoDashboard[]));
    setCadetes((perfiles.data ?? []) as CadeteDashboard[]);
    setRutasActivas((rutas.data ?? []) as RutaDashboard[]);
    setPresentes((presencia.data ?? []).map((s) => s.courier_id));
    const firma = JSON.stringify([pedidos.data, cocina.data, perfiles.data, rutas.data, presencia.data]);
    if (firmaDatos.current && firmaDatos.current !== firma) {
      setRecomendaciones((actual) => actual ? { ...actual, routes: retainCurrentTrips(actual.routes ?? [], listos, active), recommendations: [], stale: true } : actual);
    }
    firmaDatos.current = firma;
    if (!pedidos.data?.length && !cocina.data?.length) setRecomendaciones(null);
    setError("");
    setCargando(false);
    return true;
  }, []);

  useOperationalUpdates(cargarDatos);

  const actualizarRecomendaciones = useCallback(async () => {
    if (calculandoRef.current) return;
    calculandoRef.current = true;

    setCargandoRecomendaciones(true);
    setErrorRecomendaciones("");
    try {
      const firmaInicial = firmaDatos.current;
      const { data: { session } } = await createClient().auth.getSession();
      const response = await fetch("/api/rutas/optimizar", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
        },
        body: JSON.stringify({ courierIds: cadetesDespacho.filter((c) => (c.vuelta?.cantidad ?? 0) < MAX_TRIP_ORDERS).slice(0, 40).map((cadete) => cadete.id) }),
      });
      const result = await response.json() as RespuestaRecomendaciones;
      if (!response.ok) throw new Error(result.error || "No se pudieron calcular las recomendaciones.");
      const stale = firmaInicial !== firmaDatos.current;
      const context = contextoPlanRef.current;
      setRecomendaciones({ ...result, routes: retainCurrentTrips(result.routes ?? [], context.ready, context.active), stale, recommendations: stale ? [] : result.recommendations });
    } catch (error) {
      setErrorRecomendaciones(error instanceof Error ? error.message : "No se pudieron calcular las recomendaciones.");
      setRecomendaciones((actual) => actual ? { ...actual, stale: true, recommendations: [] } : actual);
    } finally {
      setCargandoRecomendaciones(false);
      calculandoRef.current = false;
    }
  }, [cadetesDespacho]);

  const firmaListos = JSON.stringify(pedidosListos.map(p => [p.id, p.delivery_latitude, p.delivery_longitude]));
  useEffect(() => {
    if (!pedidosListos.length) { firmaCalculada.current = ""; return; }
    if (cargando || cargandoRecomendaciones || firmaCalculada.current === firmaListos) return;
    const timer = setTimeout(() => {
      firmaCalculada.current = firmaListos;
      void actualizarRecomendaciones();
    }, 350);
    return () => clearTimeout(timer);
  }, [cargando, cargandoRecomendaciones, firmaListos, pedidosListos.length, actualizarRecomendaciones]);


  return (
    <div className="operations-dashboard space-y-5">
      {error && <p role="alert" className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 text-sm">{error}</p>}

      <ModoServicio>{(servicio) => <div>
        <DespachoMapa opcionesPedidos={servicio} vistaServicio={!servicio} pedidos={pedidosListos} pedidosEnCocina={pedidosCocina} cadetes={cadetesDespacho} propuestas={recomendaciones?.routes} onAsignado={cargarDatos} onCalcular={() => void actualizarRecomendaciones()} calculando={cargandoRecomendaciones} planCalculado={Boolean(recomendaciones)} errorCalculo={errorRecomendaciones} sinUbicacion={pedidosListos.filter((p) => !Number.isFinite(p.delivery_latitude) || !Number.isFinite(p.delivery_longitude)).length} planDesactualizado={recomendaciones?.stale} panelCocina={<CocinaMapa servicio={servicio} pedidos={pedidosCocina} sugerencias={recomendaciones?.recommendations ?? []} desactualizado={recomendaciones?.stale} calculando={cargandoRecomendaciones} errorCalculo={errorRecomendaciones} onCalcular={() => void actualizarRecomendaciones()} onListo={cargarDatos} />} />
      </div>}</ModoServicio>

      <CerrarTurno />
    </div>
  );
}
