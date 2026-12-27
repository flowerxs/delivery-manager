"use client";

import { useCallback, useState } from "react";
import { createClient } from "../../utils/supabase/client";
import { useOperationalUpdates } from "../../utils/supabase/live-updates";

type Turno = { id: string; shift_code: string; is_available: boolean; delivery_fee_total: number | string; assigned_order_count: number };
type Envio = { route_id: string; order_id: string; order_number: number; delivery_fee: number | string | null; assigned_at: string; cancelled_at?: string | null };
const horarios = ["11:30-15:30", "15:00-23:00", "19:30-00:00"];

export default function DisponibilidadCadete() {
  const [turno, setTurno] = useState<Turno | null>(null);
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [horario, setHorario] = useState(horarios[0]);
  const [cargando, setCargando] = useState(true);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const cargar = useCallback(async () => {
    const db = createClient();
    const { data: { user } } = await db.auth.getUser();
    if (!user) { setError("Volvé a ingresar para marcar tu disponibilidad."); setCargando(false); return false; }
    const { data, error: fallo } = await db.from("courier_shifts")
      .select("id, shift_code, is_available, delivery_fee_total, assigned_order_count")
      .eq("courier_id", user.id).is("ended_at", null).maybeSingle();
    if (fallo) { setError("Falta actualizar la disponibilidad de cadetes en Supabase."); setCargando(false); return false; }
    setTurno(data);
    if (data) {
      const historial = await db.from("courier_shift_orders").select("*")
        .eq("shift_id", data.id).order("assigned_at", { ascending: false });
      if (historial.error) { setError("No se pudo cargar el historial del turno. Revisá la actualización de Supabase."); setCargando(false); return false; }
      else { setEnvios(historial.data ?? []); setError(""); }
    } else { setEnvios([]); setError(""); }
    setCargando(false);
    return true;
  }, []);
  useOperationalUpdates(cargar, ["courier_shifts", "courier_shift_orders", "operating_shift_closures"]);
  async function cambiar() {
    setOcupado(true); setError("");
    try {
      const db = createClient();
      const resultado = turno?.is_available
        ? await db.rpc("check_out_courier")
        : await db.rpc("check_in_courier", { p_shift_code: turno?.shift_code ?? horario });
      if (resultado.error) throw new Error(resultado.error.message);
      await cargar();
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo actualizar tu disponibilidad."); }
    finally { setOcupado(false); }
  }
  return <section className="mb-5 rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF] p-5 text-[#3A0F3D]">
    <div className="flex flex-wrap items-center justify-between gap-3"><h2 className="text-xl font-bold">Mi turno de trabajo</h2><span className="rounded-full bg-[#B794F4]/20 px-3 py-2 font-semibold">{cargando ? "Cargando…" : turno?.is_available ? "Disponible" : "No disponible"}</span></div>
    <p className="mt-3 text-sm text-[#765E73]">Al cambiar el turno del local, volvé a marcarte disponible. Tus pedidos y envíos acumulados continúan en tu turno de trabajo.</p>
    {turno ? <div className="mt-4 rounded-xl bg-[#FAF7F1] p-4"><strong>Horario {turno.shift_code.replace("-", " a ")}</strong><p className="mt-2">{turno.assigned_order_count} pedidos asignados · $U {Number(turno.delivery_fee_total).toLocaleString("es-UY")} acumulados</p></div> : <label className="mt-4 block font-semibold">Elegí tu turno<select value={horario} onChange={(e) => setHorario(e.target.value)} disabled={ocupado || cargando} className="mt-2 min-h-14 w-full rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] px-3">{horarios.map((h) => <option key={h} value={h}>{h.replace("-", " a ")}</option>)}</select></label>}
    {error && <p role="alert" className="mt-3">{error}</p>}
    <button type="button" disabled={ocupado || cargando} onClick={() => void cambiar()} className="mt-4 min-h-14 w-full rounded-xl bg-[#FF8F7A] px-5 py-3 font-bold disabled:opacity-50">{ocupado ? "Actualizando…" : turno?.is_available ? "Dejar de estar disponible" : turno ? "Volver a estar disponible" : "Ingresar a mi turno"}</button>
    {turno && <details className="mt-4"><summary className="flex min-h-12 cursor-pointer items-center font-semibold">Mis pedidos de todo este turno ({envios.length})</summary><ul className="space-y-2">{envios.map((e) => <li key={`${e.route_id}-${e.order_id}`} className="rounded-xl bg-[#FAF7F1] p-3">Pedido #{String(e.order_number).padStart(3, "0")} · <span className={e.cancelled_at ? "line-through" : ""}>{e.delivery_fee === null ? "Tarifa pendiente" : `$U ${Number(e.delivery_fee).toLocaleString("es-UY")}`}</span>{e.cancelled_at && <strong className="ml-2 text-sm">Cancelado · no suma</strong>}<span className="ml-2 text-sm text-[#765E73]">{new Date(e.assigned_at).toLocaleString("es-UY")}</span></li>)}</ul></details>}
  </section>;
}
