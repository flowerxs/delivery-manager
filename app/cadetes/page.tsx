"use client";

import { useCallback, useMemo, useState } from "react";
import SectionHeader from "../components/SectionHeader";
import CerrarVuelta from "../components/CerrarVuelta";
import IniciarTurnoCadete from "../components/IniciarTurnoCadete";
import VincularCadeteDelysoft from "../components/VincularCadeteDelysoft";
import EditarPerfilCadete from "../components/EditarPerfilCadete";
import { createClient } from "../../utils/supabase/client";
import { useOperationalUpdates } from "../../utils/supabase/live-updates";

type Cadete = { id: string; full_name: string | null; delysoft_courier_id: number | null };
type Turno = {
  is_available: boolean;
  id: string;
  courier_id: string;
  shift_code: string;
  pos_number: number | null;
  started_at: string;
  delivery_fee_total: number | string;
  delivery_zone_totals: Record<string, { name: string; total: number | string }> | null;
  assigned_order_count: number;
  orders_without_fee_count: number;
};
type RutaActiva = { id: string; courier_id: string; status: "assigned" | "on_route"; route_orders: { order_id: string; orders: { status: string } | null }[] };

const TURNOS = [
  { value: "11:30-15:30", label: "11:30 a 15:30" },
  { value: "15:00-23:00", label: "15:00 a 23:00" },
  { value: "19:30-00:00", label: "19:30 a 00:00" },
];
const formatoPesos = new Intl.NumberFormat("es-UY", {
  style: "currency",
  currency: "UYU",
  maximumFractionDigits: 0,
});

const NOMBRES_CADETES = ["Alexander", "Anderson", "Erasmo", "Ricardo", "Federico"] as const;

function nombreVisible(nombre: string | null) {
  const cuenta = nombre?.trim().match(/^cadete\s*([1-5])$/i);
  return cuenta ? NOMBRES_CADETES[Number(cuenta[1]) - 1] : nombre;
}

function iniciales(nombre: string | null) {
  return (nombre || "Cadete")
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((parte) => parte[0])
    .join("")
    .toLocaleUpperCase("es-UY");
}

export default function CadetesPage() {
  const [cadetes, setCadetes] = useState<Cadete[]>([]);
  const [turnos, setTurnos] = useState<Turno[]>([]);
  const [rutasActivas, setRutasActivas] = useState<RutaActiva[]>([]);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState("");
  const [error, setError] = useState("");

  const cargarDatos = useCallback(async () => {
    const supabase = createClient();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) {
      setError("Iniciá sesión para consultar los cadetes.");
      setCargando(false);
      return false;
    }

    const { data: perfil, error: errorPerfil } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", auth.user.id)
      .maybeSingle();
    if (errorPerfil || !["admin", "operations"].includes(perfil?.role ?? "")) {
      setError("Esta sección es solo para el personal de operaciones.");
      setCargando(false);
      return false;
    }

    const [perfiles, turnosActivos, rutas] = await Promise.all([
      supabase.from("profiles").select("id, full_name, delysoft_courier_id").eq("role", "courier").order("full_name"),
      supabase
        .from("courier_shifts")
        .select("id, courier_id, shift_code, pos_number, is_available, started_at, delivery_fee_total, delivery_zone_totals, assigned_order_count, orders_without_fee_count")
        .is("ended_at", null),
      supabase
        .from("delivery_routes")
        .select("id, courier_id, status, route_orders(order_id, orders(status))")
        .in("status", ["assigned", "on_route"]),
    ]);
    const errorCarga = perfiles.error ?? turnosActivos.error ?? rutas.error;
    if (errorCarga) {
      setError("No se pudo cargar la sección Cadetes. Aplicá la actualización de Supabase e intentá de nuevo.");
      setCargando(false);
      return false;
    }

    setCadetes((perfiles.data ?? []) as Cadete[]);
    setTurnos((turnosActivos.data ?? []) as Turno[]);
    setRutasActivas((rutas.data ?? []) as unknown as RutaActiva[]);
    setError("");
    setCargando(false);
    return true;
  }, []);

  useOperationalUpdates(cargarDatos);

  const turnosPorCadete = useMemo(
    () => new Map(turnos.map((turno) => [turno.courier_id, turno])),
    [turnos],
  );
  const cadetesEnTurno = turnos.length;
  const cadetesEnReparto = new Set(rutasActivas.map((ruta) => ruta.courier_id)).size;

  const finalizarTurno = async (turno: Turno, cadete: Cadete) => {
    setOcupado(cadete.id);
    setMensaje("");
    setError("");
    const { error: errorFin } = await createClient().rpc("end_courier_shift", {
      p_shift_id: turno.id,
    });
    setOcupado(null);
    if (errorFin) {
      setError(errorFin.message || `No se pudo finalizar el turno de ${cadete.full_name ?? "Cadete"}.`);
      return;
    }
    setMensaje(`Turno finalizado para ${cadete.full_name ?? "el cadete"}.`);
    await cargarDatos();
  };

  const hora = (fecha: string) => new Date(fecha).toLocaleTimeString("es-UY", {
    hour: "2-digit",
    minute: "2-digit",
  });

  return (
    <main className="operations-main min-h-screen bg-[#FAF7F1] px-4 py-5 pb-24 text-[#3A0F3D] sm:px-6 sm:pt-8 lg:pb-10 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <SectionHeader
          eyebrow="Gestión del equipo"
          title="Cadetes"
          description="Turnos, repartos y envíos en un solo lugar. El costo se suma al cadete cuando le asignás cada pedido."
          aside={<div className="relative z-10 flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3 backdrop-blur-sm">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#B794F4] text-xl text-[#3A0F3D]" aria-hidden="true">✦</span>
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#FAF7F1]/65">Resumen del turno</p>
                <p className="mt-0.5 text-sm font-semibold">{cargando ? "Actualizando equipo…" : `${cadetesEnTurno} cadetes activos`}</p>
              </div>
            </div>}
        />

        <section aria-label="Resumen de cadetes" className="shift-summary mb-6 grid grid-cols-3 gap-2 sm:mb-8 sm:gap-4">
          {[
            { label: "Cadetes registrados", value: cargando ? "—" : cadetes.length, icon: "01", tone: "bg-[#B794F4]/25 text-[#3A0F3D]" },
            { label: "En turno", value: cargando ? "—" : cadetesEnTurno, icon: "02", tone: "bg-[#FF8F7A]/25 text-[#3A0F3D]" },
            { label: "Con vuelta activa", value: cargando ? "—" : cadetesEnReparto, icon: "03", tone: "bg-[#3A0F3D] text-[#FAF7F1]" },
          ].map((dato) => (
            <div key={dato.label} className="group flex min-w-0 items-center gap-1.5 rounded-2xl border border-[#E8DCE7] bg-white p-2 shadow-[0_8px_24px_-18px_rgba(58,15,61,0.45)] transition hover:-translate-y-0.5 hover:shadow-lg sm:gap-4 sm:p-5">
              <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold tracking-widest sm:h-12 sm:w-12 sm:rounded-2xl sm:text-xs ${dato.tone}`}>{dato.icon}</span>
              <div className="min-w-0">
                <p className="text-sm font-medium leading-tight text-[#765E73] sm:text-sm">{dato.label}</p>
                <p className="mt-0.5 text-xl font-bold tracking-tight text-[#3A0F3D] sm:text-3xl">{dato.value}</p>
              </div>
            </div>
          ))}
        </section>

      {mensaje && <p role="status" className="mb-4 rounded-lg border border-[#B794F4] bg-white p-4 text-sm">{mensaje}</p>}
      {error && <p role="alert" className="mb-4 rounded-lg border border-red-300 bg-white p-4 text-sm text-red-800">{error}</p>}

      <section className="courier-panel rounded-[1.75rem] border border-[#E8DCE7] bg-white p-4 shadow-[0_18px_48px_-34px_rgba(58,15,61,0.45)] sm:p-6 lg:p-8">
        <div className="courier-panel-heading mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#A47ACF]">Operación diaria</p>
            <h2 className="mt-1 text-2xl font-bold tracking-tight text-[#3A0F3D]">Equipo de reparto</h2>
            <p className="mt-1 max-w-2xl text-sm leading-6 text-[#765E73]">Elegí el turno de cada cadete. El acumulado se reinicia al abrir un turno nuevo.</p>
          </div>
          <span className="rounded-full bg-[#FAF7F1] px-3 py-1.5 text-xs font-semibold text-[#765E73]">Actualización automática</span>
        </div>

        {cargando ? <p className="text-sm text-[#765E73]">Cargando cadetes…</p> : cadetes.length === 0 ? (
          <p className="rounded-lg bg-[#FAF7F1] p-4 text-sm text-[#765E73]">Todavía no hay cuentas con rol de cadete.</p>
        ) : (
          <div className="courier-grid grid grid-cols-1 gap-4 md:grid-cols-2 sm:gap-4">
            {cadetes.map((cadete) => {
              const nombre = nombreVisible(cadete.full_name);
              const turno = turnosPorCadete.get(cadete.id);
              const rutasCadete = rutasActivas.filter((ruta) => ruta.courier_id === cadete.id);
              const enCamino = rutasCadete.some((ruta) => ruta.status === "on_route");
              const vueltaAsignada = rutasCadete.length > 0;
              const turnoLabel = TURNOS.find((opcion) => opcion.value === turno?.shift_code)?.label ?? turno?.shift_code;
              return (
                <article key={cadete.id} className="courier-card group relative min-w-0 overflow-hidden rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-2.5 transition duration-200 hover:-translate-y-0.5 hover:border-[#B794F4] hover:shadow-[0_14px_34px_-22px_rgba(58,15,61,0.55)] sm:rounded-2xl sm:p-5">
                  <div className={`absolute inset-x-0 top-0 h-1 ${vueltaAsignada ? "bg-[#FF8F7A]" : turno ? "bg-[#B794F4]" : "bg-[#E8DCE7]"}`} />
                  <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div className="flex min-w-0 items-center gap-3">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#B794F4] to-[#E9D9FF] text-sm font-extrabold text-[#3A0F3D] shadow-sm sm:h-12 sm:w-12 sm:rounded-2xl sm:text-sm">{iniciales(nombre)}</span>
                      <div className="min-w-0">
                        <h3 className="truncate text-xs font-bold text-[#3A0F3D] sm:text-lg">{nombre || "Cadete sin nombre"}</h3>
                        <p className="mt-0.5 text-sm leading-tight text-[#765E73] sm:text-sm">{enCamino ? "En reparto" : vueltaAsignada ? "Vuelta asignada" : turno?.is_available ? "En turno · Disponible" : turno ? "Turno abierto · No disponible" : "Sin turno activo"}</p>
                      </div>
                    </div>
                    <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-1 text-xs font-bold sm:gap-2 sm:px-3 sm:py-1.5 sm:text-xs ${vueltaAsignada ? "bg-[#FF8F7A]/20 text-[#3A0F3D]" : turno ? "bg-[#B794F4]/25 text-[#3A0F3D]" : "bg-white text-[#765E73]"}`}>
                      <span className={`h-1.5 w-1.5 rounded-full ${vueltaAsignada ? "bg-[#FF8F7A]" : turno ? "bg-[#8F63C9]" : "bg-[#B7A9B8]"}`} />
                      {enCamino ? "En camino" : vueltaAsignada ? "Asignado" : turno?.is_available ? "Disponible" : "No disponible"}
                    </span>
                  </div>

                  <EditarPerfilCadete cadeteId={cadete.id} nombre={cadete.full_name} nombreVisible={nombre} onGuardado={cargarDatos} />
                  <VincularCadeteDelysoft key={cadete.id + ":" + cadete.delysoft_courier_id} cadeteId={cadete.id} nombre={nombre || "Cadete"} delysoftId={cadete.delysoft_courier_id ?? null} onCambio={cargarDatos} />
                  {rutasCadete.map((ruta) => <div key={ruta.id} className="mt-4 rounded-2xl border border-[#B794F4]/50 bg-white p-3 sm:p-4"><p className="text-sm font-semibold">Vuelta actual · {ruta.route_orders.length} pedidos</p><CerrarVuelta rutaId={ruta.id} cadete={nombre || "Cadete"} pendientes={ruta.route_orders.filter((pedido) => pedido.orders?.status !== "delivered").length} pedidosIds={ruta.route_orders.map((pedido) => pedido.order_id)} onCambio={cargarDatos} /></div>)}
                  {turno ? (
                    <>
                      <div className="courier-totals mt-3 grid grid-cols-2 gap-1.5 sm:mt-5 sm:gap-3">
                        <div className="min-w-0 rounded-xl border border-[#E8DCE7] bg-white p-2 sm:rounded-2xl sm:p-4">
                          <p className="text-xs font-semibold uppercase leading-tight tracking-wide text-[#765E73] sm:text-xs">Acumulado del turno</p>
                          <p className="mt-1 break-words text-base font-extrabold tracking-tight text-[#3A0F3D] sm:mt-2 sm:text-2xl">{formatoPesos.format(Number(turno.delivery_fee_total) || 0)}</p>
                          <p className="mt-1 inline-flex rounded-full bg-[#B794F4]/20 px-2.5 py-1 text-xs font-semibold text-[#3A0F3D]">{turnoLabel}</p>
                        </div>
                        <div className="min-w-0 rounded-xl border border-[#E8DCE7] bg-white p-2 sm:rounded-2xl sm:p-4">
                          <p className="text-xs font-semibold uppercase leading-tight tracking-wide text-[#765E73] sm:text-xs">Pedidos asignados</p>
                          <p className="mt-1 text-base font-extrabold tracking-tight text-[#3A0F3D] sm:mt-2 sm:text-2xl">{turno.assigned_order_count}</p>
                          <p className="mt-1 text-xs leading-tight text-[#8A7788] sm:text-xs">Turno iniciado {hora(turno.started_at)}</p>
                        </div>
                      </div>
                      {Object.keys(turno.delivery_zone_totals ?? {}).length > 0 && (
                        <div className="mt-3 rounded-2xl border border-[#E8DCE7] bg-white p-4">
                          <p className="text-xs font-bold uppercase tracking-wide text-[#765E73]">Acumulado por zona de Misushi</p>
                          <ul className="mt-2 space-y-1 text-sm">
                            {Object.values(turno.delivery_zone_totals ?? {}).map((zona, index) => (
                              <li key={`${zona.name}-${index}`} className="flex justify-between gap-3 border-b border-[#E8DCE7]/70 py-2 last:border-b-0">
                                <span className="text-[#594458]">{zona.name}</span>
                                <span className="font-semibold">{formatoPesos.format(Number(zona.total) || 0)}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {turno.orders_without_fee_count > 0 && (
                        <p className="mt-3 rounded-xl border border-[#FF8F7A]/50 bg-[#FF8F7A]/10 px-3 py-2.5 text-sm text-[#3A0F3D]">
                          {turno.orders_without_fee_count} {turno.orders_without_fee_count === 1 ? "pedido no tiene" : "pedidos no tienen"} una tarifa registrada y no se incluyó en el total.
                        </p>
                      )}
                      {rutasCadete.length > 0 && <p className="mt-3 text-xs text-[#765E73]">Terminá las vueltas activas antes de cerrar este turno.</p>}
                      {turno.is_available ? <details className="mt-3 text-sm"><summary className="min-h-11 cursor-pointer py-3 font-semibold">{turno.pos_number ? "POS " + turno.pos_number : "Sin POS"} · Cambiar</summary><IniciarTurnoCadete key={turno.id + ":" + turno.pos_number} cadeteId={cadete.id} nombre={nombre || "Cadete"} horarioAbierto={turno.shift_code} posActual={turno.pos_number} soloPos onCambio={cargarDatos} /></details> : <IniciarTurnoCadete key={turno.id + ":" + turno.pos_number} cadeteId={cadete.id} nombre={nombre || "Cadete"} horarioAbierto={turno.shift_code} posActual={turno.pos_number} onCambio={cargarDatos} />}
                      <button
                        type="button"
                        disabled={ocupado === cadete.id || rutasCadete.length > 0}
                        onClick={() => void finalizarTurno(turno, cadete)}
                        className="mt-4 min-h-12 w-full rounded-xl border border-[#3A0F3D]/20 bg-white px-4 py-2 text-sm font-semibold text-[#3A0F3D] transition hover:border-[#3A0F3D] hover:bg-[#FAF7F1] disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
                      >
                        {ocupado === cadete.id ? "Cerrando…" : "Finalizar turno"}
                      </button>
                    </>
                  ) : (
                    <IniciarTurnoCadete cadeteId={cadete.id} nombre={nombre || "Cadete"} onCambio={cargarDatos} />
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

        <p className="courier-footnote mt-5 px-1 text-xs leading-5 text-[#8A7788]">La lista se actualiza automáticamente. Los importes se suman al asignar el pedido y el total vuelve a cero al iniciar un turno nuevo.</p>
      </div>
    </main>
  );
}
