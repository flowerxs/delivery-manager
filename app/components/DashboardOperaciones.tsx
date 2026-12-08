"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ModoServicio from "./ModoServicio";
import DespachoMapa, { type PropuestaMapa } from "./DespachoMapa";
import { createClient } from "../../utils/supabase/client";
import CerrarTurno from "./CerrarTurno";
import CocinaMapa, { type PedidoCocinaMapa } from "./CocinaMapa";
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
  const primerCalculoRef = useRef(false);
  const calculandoRef = useRef(false);
  const contextoPlanRef = useRef<{ ready: PedidoDashboard[]; active: ActiveTripContext[] }>({ ready: [], active: [] });
  const mapaRef = useRef<HTMLDivElement>(null);
  const [enfoque, setEnfoque] = useState<{ id: string; version: number } | null>(null);
  const pedidoEnfocado = [...pedidosListos, ...pedidosCocina].find((pedido) => pedido.id === enfoque?.id) ?? null;
  function verEnMapa(pedido: PedidoCocinaMapa) {
    setEnfoque((actual) => ({ id: pedido.id, version: (actual?.version ?? 0) + 1 }));
    mapaRef.current?.focus({ preventScroll: true });
    mapaRef.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  const cadetesDisponibles = useMemo(
    () => cadetes.filter((cadete) => presentes.includes(cadete.id) && !rutasActivas.some((ruta) => ruta.courier_id === cadete.id)),
    [cadetes, rutasActivas, presentes],
  );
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
    primerCalculoRef.current = true;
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
        body: JSON.stringify({ courierIds: cadetesDespacho.filter((c) => (c.vuelta?.cantidad ?? 0) < MAX_TRIP_ORDERS).slice(0, 3).map((cadete) => cadete.id) }),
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

  useEffect(() => {
    if (cargando || pedidosListos.length < 3 || primerCalculoRef.current) return;
    const timer = setTimeout(() => { if (!primerCalculoRef.current) void actualizarRecomendaciones(); }, 0);
    return () => clearTimeout(timer);
  }, [cargando, pedidosListos.length, actualizarRecomendaciones]);


  return (
    <div className="operations-dashboard space-y-5">
      {error && <p role="alert" className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 text-sm">{error}</p>}

      <section aria-label="Resumen del turno" className="shift-summary mb-1 grid grid-cols-3 gap-2 sm:gap-5">
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">Listos</p>
          <p className="mt-2 text-2xl font-bold sm:mt-3 sm:text-4xl">{cargando ? "—" : pedidosListos.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">En cocina</p>
          <p className="mt-2 text-2xl font-bold text-[#B794F4] sm:mt-3 sm:text-4xl">{cargando ? "—" : pedidosCocina.length}</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">Cadetes libres</p>
          <p className="mt-2 text-2xl font-bold text-[#3A0F3D] sm:mt-3 sm:text-4xl">{cargando ? "—" : cadetesDisponibles.length}</p>
        </div>
      </section>

      <ModoServicio>{(servicio) => <div ref={mapaRef} tabIndex={-1} aria-label="Mapa del despacho" className="scroll-mt-4 focus-visible:outline-2 focus-visible:outline-[#B794F4]">
        <DespachoMapa pedidos={pedidosListos} cadetes={cadetesDespacho} propuestas={recomendaciones?.routes} onAsignado={cargarDatos} pedidoEnfocado={pedidoEnfocado} enfoqueVersion={enfoque?.version} onCerrarEnfoque={() => setEnfoque(null)} onCalcular={() => void actualizarRecomendaciones()} calculando={cargandoRecomendaciones} planCalculado={Boolean(recomendaciones)} errorCalculo={errorRecomendaciones} sinUbicacion={pedidosListos.filter((p) => !Number.isFinite(p.delivery_latitude) || !Number.isFinite(p.delivery_longitude)).length} planDesactualizado={recomendaciones?.stale} panelCocina={<CocinaMapa servicio={servicio} pedidos={pedidosCocina} sugerencias={recomendaciones?.recommendations ?? []} desactualizado={recomendaciones?.stale} calculando={cargandoRecomendaciones} errorCalculo={errorRecomendaciones} onCalcular={() => void actualizarRecomendaciones()} onVer={verEnMapa} onListo={cargarDatos} />} />
      </div>}</ModoServicio>

      <details className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-4"><summary className="flex min-h-12 cursor-pointer items-center font-semibold">Turno del local</summary><CerrarTurno /></details>
    </div>
  );
}
