"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import MapaInteractivo, { type PuntoMapa } from "./MapaInteractivo";
import { createClient } from "../../utils/supabase/client";
import CerrarTurno from "./CerrarTurno";
import { useOperationalUpdates } from "../../utils/supabase/live-updates";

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
type RutaDashboard = { courier_id: string; status: string };
type Recomendacion = {
  order: PedidoDashboard;
  recommendedCourierName: string | null;
  additionalSeconds: number;
  additionalMeters: number;
};
type RespuestaRecomendaciones = {
  recommendations: Recomendacion[];
  unreadyWithoutCoordinates: number;
  error?: string;
};

const BASE_MISUSHI = { lat: -34.914198, lng: -56.1589803 };

export default function DashboardOperaciones() {
  const [pedidosListos, setPedidosListos] = useState<PedidoDashboard[]>([]);
  const [pedidosCocina, setPedidosCocina] = useState<PedidoDashboard[]>([]);
  const [cadetes, setCadetes] = useState<CadeteDashboard[]>([]);
  const [rutasActivas, setRutasActivas] = useState<RutaDashboard[]>([]);
  const [presentes, setPresentes] = useState<string[]>([]);
  const [cargando, setCargando] = useState(true);
  const [error, setError] = useState("");
  const [recomendacionesAbiertas, setRecomendacionesAbiertas] = useState(false);
  const [cargandoRecomendaciones, setCargandoRecomendaciones] = useState(false);
  const [recomendaciones, setRecomendaciones] = useState<RespuestaRecomendaciones | null>(null);
  const [errorRecomendaciones, setErrorRecomendaciones] = useState("");
  const firmaDatos = useRef("");

  const cadetesDisponibles = useMemo(
    () => cadetes.filter((cadete) => presentes.includes(cadete.id) && !rutasActivas.some((ruta) => ruta.courier_id === cadete.id)),
    [cadetes, rutasActivas, presentes],
  );

  const cargarDatos = useCallback(async () => {
    const supabase = createClient();
    const [pedidos, cocina, perfiles, rutas, presencia] = await Promise.all([
      supabase.from("orders").select("id, order_number, customer_name, delivery_address, delivery_latitude, delivery_longitude, zone, status").eq("status", "ready").order("created_at", { ascending: true }),
      supabase.from("orders").select("id").in("status", ["pending", "preparing"]),
      supabase.from("profiles").select("id, full_name").eq("role", "courier"),
      supabase.from("delivery_routes").select("courier_id, status").in("status", ["assigned", "on_route"]),
      supabase.from("courier_shifts").select("courier_id").is("ended_at", null).eq("is_available", true),
    ]);
    const cargaError = pedidos.error ?? cocina.error ?? perfiles.error ?? rutas.error ?? presencia.error;
    if (cargaError) {
      setError("No se pudo cargar el resumen. Revisá la conexión e intentá actualizar.");
      setCargando(false);
      return;
    }
    setPedidosListos((pedidos.data ?? []) as PedidoDashboard[]);
    setPedidosCocina((cocina.data ?? []) as PedidoDashboard[]);
    setCadetes((perfiles.data ?? []) as CadeteDashboard[]);
    setRutasActivas((rutas.data ?? []) as RutaDashboard[]);
    setPresentes((presencia.data ?? []).map((s) => s.courier_id));
    const firma = JSON.stringify([pedidos.data, cocina.data, perfiles.data, rutas.data, presencia.data]);
    if (firmaDatos.current && firmaDatos.current !== firma) {
      setRecomendaciones(null);
      setErrorRecomendaciones("Cambió la actividad del local. Actualizá la recomendación para ver una propuesta vigente.");
    }
    firmaDatos.current = firma;
    if (!pedidos.data?.length && !cocina.data?.length) setRecomendaciones(null);
    setError("");
    setCargando(false);
  }, []);

  useOperationalUpdates(cargarDatos);

  const puntosMapa = useMemo<PuntoMapa[]>(() => [
    {
      id: "misushi-mvd",
      lat: BASE_MISUSHI.lat,
      lng: BASE_MISUSHI.lng,
      titulo: "Local MISUSHI_MVD · salida y regreso",
      color: "#3A0F3D",
    },
    ...pedidosListos
      .filter((pedido) => Number.isFinite(pedido.delivery_latitude) && Number.isFinite(pedido.delivery_longitude))
      .map((pedido) => ({
        id: pedido.id,
        lat: pedido.delivery_latitude as number,
        lng: pedido.delivery_longitude as number,
        titulo: `Pedido #${String(pedido.order_number).padStart(3, "0")}`,
        numeroPedido: pedido.order_number,
        detalle: `${pedido.customer_name} · ${pedido.zone} · ${pedido.delivery_address}`,
        color: "#F04438",
      })),
  ], [pedidosListos]);

  const pedidosSinUbicacion = pedidosListos.filter(
    (pedido) => !Number.isFinite(pedido.delivery_latitude) || !Number.isFinite(pedido.delivery_longitude),
  );

  const actualizarRecomendaciones = useCallback(async () => {
    if (cadetesDisponibles.length < 3) {
      setErrorRecomendaciones("Para calcular recomendaciones hacen falta 3 cadetes libres.");
      return;
    }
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
        body: JSON.stringify({ courierIds: cadetesDisponibles.slice(0, 3).map((cadete) => cadete.id) }),
      });
      const result = await response.json() as RespuestaRecomendaciones;
      if (!response.ok) throw new Error(result.error || "No se pudieron calcular las recomendaciones.");
      if (firmaInicial !== firmaDatos.current) throw new Error("Los pedidos cambiaron mientras calculábamos. Volvé a actualizar la recomendación.");
      setRecomendaciones(result);
    } catch (error) {
      setErrorRecomendaciones(error instanceof Error ? error.message : "No se pudieron calcular las recomendaciones.");
      setRecomendaciones(null);
    } finally {
      setCargandoRecomendaciones(false);
    }
  }, [cadetesDisponibles]);

  const alternarRecomendaciones = () => {
    const abrir = !recomendacionesAbiertas;
    setRecomendacionesAbiertas(abrir);
    if (abrir) void actualizarRecomendaciones();
  };

  return (
    <div className="space-y-8">
      <CerrarTurno />
      {error && <p role="alert" className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-4 text-sm">{error}</p>}

      <section aria-label="Resumen del turno" className="mb-1 grid grid-cols-3 gap-2 sm:gap-5">
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">Pedidos listos</p>
          <p className="mt-2 text-2xl font-bold sm:mt-3 sm:text-4xl">{cargando ? "—" : pedidosListos.length}</p>
          <p className="mt-1 text-sm leading-tight text-[#8A7788] sm:mt-2 sm:text-xs">Esperando cadete</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">En cocina</p>
          <p className="mt-2 text-2xl font-bold text-[#B794F4] sm:mt-3 sm:text-4xl">{cargando ? "—" : pedidosCocina.length}</p>
          <p className="mt-1 text-sm leading-tight text-[#8A7788] sm:mt-2 sm:text-xs">Pendientes o en preparación</p>
        </div>
        <div className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
          <p className="text-sm leading-tight text-[#765E73] sm:text-sm">Cadetes disponibles</p>
          <p className="mt-2 text-2xl font-bold text-[#3A0F3D] sm:mt-3 sm:text-4xl">{cargando ? "—" : cadetesDisponibles.length}</p>
          <p className="mt-1 text-sm leading-tight text-[#8A7788] sm:mt-2 sm:text-xs">Sin vuelta activa</p>
        </div>
      </section>

      <section className="rounded-xl border border-[#E8DCE7] bg-[#FFFFFF] p-2.5 sm:p-6">
        <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-xs font-semibold sm:text-lg">Pedidos listos en el mapa</h3>
            <p className="mt-1 text-sm text-[#765E73] sm:text-sm">Todos los puntos listos para salir y el local como referencia para organizar la vuelta.</p>
          </div>
          <span className="rounded-full bg-[#FF8F7A]/25 px-3 py-1 text-sm font-semibold">{pedidosListos.length} listos</span>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
          <div className="min-w-0">
            <MapaInteractivo puntos={puntosMapa} altura="h-[300px] sm:h-[420px] xl:h-[520px]" ajustarAPuntos etiqueta="Mapa con todos los pedidos listos y el local" />
          </div>
          <div className="min-w-0 overflow-hidden">
            <h4 className="mb-2 text-sm font-semibold uppercase tracking-wide text-[#765E73] sm:mb-3 sm:text-sm">Paradas listas</h4>
            {pedidosListos.length === 0 ? <p className="rounded-lg bg-[#FAF7F1] p-4 text-sm text-[#765E73]">Todavía no hay pedidos listos.</p> : (
              <ol className="max-h-[300px] space-y-1 overflow-y-auto pr-0.5 sm:max-h-[520px] sm:space-y-2 sm:pr-1">
                {pedidosListos.map((pedido) => (
                  <li key={pedido.id} className="rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] p-1.5 sm:p-3">
                    <strong className="block break-words text-sm leading-tight sm:text-sm">#{String(pedido.order_number).padStart(3, "0")} · {pedido.customer_name}</strong>
                    <p className="mt-1 break-words text-xs leading-tight text-[#765E73] sm:text-xs">{pedido.zone} · {pedido.delivery_address}</p>
                    {(!Number.isFinite(pedido.delivery_latitude) || !Number.isFinite(pedido.delivery_longitude)) && <p className="mt-1 text-xs text-[#B34F47] sm:text-xs">Sin ubicación</p>}
                  </li>
                ))}
              </ol>
            )}
            {pedidosSinUbicacion.length > 0 && <p className="mt-3 text-xs text-[#765E73]">{pedidosSinUbicacion.length} pedidos listos no tienen coordenadas exactas.</p>}
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-xl border border-[#E8DCE7] bg-[#FFFFFF]">
        <button type="button" onClick={alternarRecomendaciones} aria-expanded={recomendacionesAbiertas} className="flex w-full items-center justify-between gap-4 p-5 text-left sm:p-6">
          <span>
            <span className="block text-sm font-bold tracking-[0.16em] text-[#3A0F3D]">RECOMENDACIÓN</span>
            <span className="mt-1 block text-sm text-[#765E73]">Pedidos pendientes o en preparación que podrían sumarse con poco desvío.</span>
          </span>
          <span aria-hidden="true" className="text-2xl text-[#3A0F3D]">{recomendacionesAbiertas ? "−" : "+"}</span>
        </button>
        {recomendacionesAbiertas && (
          <div className="border-t border-[#E8DCE7] p-5 sm:p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-[#765E73]">Las sugerencias no se agregan a la vuelta hasta que el pedido esté listo.</p>
              <button type="button" onClick={() => void actualizarRecomendaciones()} disabled={cargandoRecomendaciones} className="rounded-lg border border-[#D6C6D8] px-4 py-2 text-sm font-medium disabled:opacity-50">
                {cargandoRecomendaciones ? "Calculando…" : "Actualizar"}
              </button>
            </div>
            {cargandoRecomendaciones && <p role="status" className="text-sm text-[#765E73]">Buscando los pedidos que mejor encajan en las vueltas…</p>}
            {errorRecomendaciones && <p role="alert" className="rounded-lg bg-[#FAF7F1] p-4 text-sm text-[#765E73]">{errorRecomendaciones}</p>}
            {!cargandoRecomendaciones && !errorRecomendaciones && recomendaciones && (
              recomendaciones.recommendations.length > 0 ? (
                <ul className="space-y-3">
                  {recomendaciones.recommendations.map((item) => (
                    <li key={item.order.id} className="rounded-lg border border-[#E8DCE7] bg-[#FAF7F1] p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <strong>Pedido #{String(item.order.order_number).padStart(3, "0")} · {item.order.customer_name}</strong>
                          <p className="mt-1 text-sm text-[#765E73]">{item.order.zone} · {item.order.delivery_address}</p>
                        </div>
                        <span className="rounded-full bg-[#B794F4]/20 px-3 py-1 text-xs font-semibold">{item.recommendedCourierName ? `Sugerido para ${item.recommendedCourierName}` : "Puede sumarse a la vuelta"}</span>
                      </div>
                      <p className="mt-3 text-sm text-[#3A0F3D]">Desvío estimado: +{Math.round(item.additionalSeconds / 60)} min · +{(item.additionalMeters / 1000).toFixed(1)} km</p>
                    </li>
                  ))}
                </ul>
              ) : <p className="rounded-lg bg-[#FAF7F1] p-4 text-sm text-[#765E73]">No hay pedidos de cocina que convenga sumar por ahora.</p>
            )}
            {recomendaciones && recomendaciones.unreadyWithoutCoordinates > 0 && <p className="mt-3 text-xs text-[#765E73]">{recomendaciones.unreadyWithoutCoordinates} pedidos de cocina no tienen una ubicación exacta para comparar.</p>}
          </div>
        )}
      </section>
    </div>
  );
}
