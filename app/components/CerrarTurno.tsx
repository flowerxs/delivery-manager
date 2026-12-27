"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";

type Resumen = { pedidos: number; cocina: number; pendientes: number; vueltas: number; direcciones: number };
type Cierre = { id: string; closed_at: string; order_count: number; kitchen_count: number; undelivered_count: number; is_day_close: boolean };

export default function CerrarTurno() {
  const [permitido, setPermitido] = useState(false);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const [error, setError] = useState("");
  const [aceptaPendientes, setAceptaPendientes] = useState(false);
  const [cierreJornada, setCierreJornada] = useState(false);
  const [historial, setHistorial] = useState<Cierre[]>([]);
  const dialogo = useRef<HTMLDialogElement>(null);
  const enviando = useRef(false);
  const solicitud = useRef<string | null>(null);
  const ultimoCierre = useRef<string | null>(null);

  useEffect(() => {
    let activo = true;
    const supabase = createClient();
    void (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data } = await supabase.from("profiles").select("role").eq("id", user.id).maybeSingle();
      if (activo) setPermitido(["admin", "operations"].includes(data?.role ?? ""));
    })();
    return () => { activo = false; };
  }, []);

  async function preparar(esCierreJornada: boolean) {
    setOcupado(true); setError(""); setResumen(null); setAceptaPendientes(false);
    setCierreJornada(esCierreJornada);
    solicitud.current = crypto.randomUUID();
    dialogo.current?.showModal();
    setAbierto(true);
    try {
      const db = createClient();
      const resultados = await Promise.all([
        db.from("orders").select("id", { count: "exact", head: true }).is("deleted_at", null),
        db.from("orders").select("id", { count: "exact", head: true }).is("deleted_at", null).in("status", ["pending", "preparing"]),
        db.from("orders").select("id", { count: "exact", head: true }).is("deleted_at", null).neq("status", "delivered"),
        db.from("delivery_routes").select("id", { count: "exact", head: true }).in("status", ["assigned", "on_route"]),
        db.from("operating_shift_closures").select("id").order("closed_at", { ascending: false }).order("id", { ascending: false }).limit(1),
        db.from("orders").select("id", { count: "exact", head: true }).is("deleted_at", null).eq("fulfillment_type", "delivery").in("status", ["pending", "preparing", "ready"]).or("delivery_latitude.is.null,delivery_longitude.is.null,delivery_fee.is.null,delivery_zone_id.is.null"),
      ]);
      if (resultados[4].error) throw new Error("Falta habilitar el cierre de turno en Supabase. Aplicá el archivo close_operating_shift.sql del proyecto.");
      if (resultados.some((r) => r.error)) throw new Error("No se pudieron consultar los pedidos y vueltas. Intentá de nuevo.");
      ultimoCierre.current = resultados[4].data?.[0]?.id ?? null;
      setResumen({ pedidos: resultados[0].count ?? 0, cocina: resultados[1].count ?? 0, pendientes: resultados[2].count ?? 0, vueltas: resultados[3].count ?? 0, direcciones: resultados[5].count ?? 0 });
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo preparar el cierre."); }
    finally { setOcupado(false); }
  }

  async function cerrar() {
    if (!resumen || enviando.current) return;
    enviando.current = true; setOcupado(true); setError("");
    try {
      const { error: fallo } = await createClient().rpc("close_operating_shift", {
        p_request_id: solicitud.current,
        p_expected_last_closure: ultimoCierre.current,
        p_confirm_pending: aceptaPendientes,
        p_close_day: cierreJornada,
      });
      if (fallo) throw new Error(fallo.message);
      window.location.assign("/?turno=cerrado");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo cerrar el turno. Volvé a consultar el resumen antes de reintentar."); }
    finally { enviando.current = false; setOcupado(false); }
  }

  async function verHistorial() {
    setError("");
    const { data, error: fallo } = await createClient().from("operating_shift_closures")
      .select("id, closed_at, order_count, kitchen_count, undelivered_count, is_day_close").order("closed_at", { ascending: false }).limit(20);
    if (fallo) setError("No se pudo consultar el historial. Revisá la actualización de Supabase.");
    else setHistorial(data ?? []);
  }

  if (!permitido) return null;
  const pendientes = Boolean(resumen && (resumen.pendientes > 0 || resumen.vueltas > 0));
  return <section className="rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-5 text-[#3A0F3D]">
    <div className="flex flex-wrap items-center justify-between gap-4">
      <h2 className="text-lg font-bold">Turno del local</h2>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={ocupado} onClick={() => void preparar(false)} className="min-h-12 rounded-xl border border-[#D6C6D8] px-4 font-bold disabled:opacity-50">Cambiar turno del local</button>
        <button type="button" disabled={ocupado} onClick={() => void preparar(true)} className="min-h-12 rounded-xl border border-[#D6C6D8] px-4 font-bold disabled:opacity-50">Cerrar jornada</button>
      </div>
    </div>
    {error && !abierto && <p role="alert" className="mt-3">{error}</p>}
    <details className="mt-4"><summary onClick={() => void verHistorial()} className="flex min-h-12 cursor-pointer items-center font-semibold">Ver cierres anteriores</summary>
      {historial.length === 0 ? <p className="text-sm text-[#765E73]">No hay cierres cargados.</p> : <ul className="space-y-2">{historial.map((c) => <li key={c.id} className="rounded-xl bg-[#FAF7F1] p-3 text-sm"><strong>{c.is_day_close ? "Cierre de jornada" : "Cambio de turno"} · {new Date(c.closed_at).toLocaleString("es-UY")}</strong><p>{c.order_count} pedidos archivados · {c.kitchen_count} en cocina · {c.undelivered_count} sin entregar al cierre</p></li>)}</ul>}
    </details>
    <dialog ref={dialogo} onClose={() => setAbierto(false)} onCancel={(e) => { if (ocupado) e.preventDefault(); }} aria-labelledby="cerrar-turno-titulo" className="m-auto max-h-[85svh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF] p-6 text-[#3A0F3D] backdrop:bg-black/60">
      <h2 id="cerrar-turno-titulo" className="text-2xl font-bold">{cierreJornada ? "¿Cerrar la jornada?" : "¿Cambiar el turno del local?"}</h2>
      {ocupado && <p role="status" className="mt-4">Procesando…</p>}
      {resumen && <div className="mt-4 space-y-3">
        <p>Se archivarán {resumen.pedidos} pedidos y sus vueltas. Los cadetes quedarán no disponibles hasta volver a ingresar.</p>
        {resumen.direcciones > 0 && <p role="alert" className="rounded-xl border border-[#FF8F7A] p-3 font-semibold">Quedan {resumen.direcciones} pedidos sin ubicación o tarifa. Al cerrar se archivarán sin completar la búsqueda. Podés volver sin cerrar y dejar que la app termine de ubicarlos.</p>}
        <p className="rounded-xl bg-[#B794F4]/20 p-4 font-semibold">{cierreJornada ? "Este es el cierre final del día: se finalizan todos los turnos de cadetes. Al ingresar para el día siguiente empezarán con cero pedidos y cero acumulado. El historial anterior queda archivado." : "Los turnos de trabajo y acumulados de los cadetes continúan. Por ejemplo, el de 15:00 a 23:00 conserva lo anterior al cierre de las 16:00."}</p>
        {pendientes && <div role="alert" className="rounded-xl border-2 border-[#FF8F7A] p-4"><strong>Hay actividad pendiente</strong><p className="mt-2">{resumen.cocina} pedidos en cocina · {resumen.pendientes} sin entregar en total · {resumen.vueltas} vueltas activas.</p><p className="mt-2">Al cerrar, estos pedidos se archivan y dejan de estar disponibles para repartir. El mapa queda vacío y se retiran las ubicaciones compartidas.</p>
          <label className="mt-3 flex min-h-14 items-center gap-3 font-semibold"><input type="checkbox" checked={aceptaPendientes} onChange={(e) => setAceptaPendientes(e.target.checked)} disabled={ocupado} className="h-6 w-6 shrink-0 accent-[#3A0F3D]" />Cerrar de todas formas y archivar los pendientes</label>
        </div>}
        <p className="text-sm text-[#765E73]">Los usuarios y cadetes se conservan. Los pedidos que ingresen después del cierre pertenecen al nuevo turno.</p>
      </div>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-[#FF8F7A] p-3">{error}</p>}
      <div className="mt-6 space-y-3">
        <button type="button" disabled={ocupado || !resumen || (pendientes && !aceptaPendientes)} onClick={() => void cerrar()} className="min-h-14 w-full rounded-xl bg-[#FF8F7A] px-5 py-3 font-bold disabled:opacity-50">{cierreJornada ? "Confirmar cierre de jornada y finalizar todos los turnos" : "Confirmar cambio de turno y empezar limpio"}</button>
        <button type="button" disabled={ocupado} onClick={() => dialogo.current?.close()} className="min-h-14 w-full rounded-xl border border-[#E8DCE7] px-5 py-3 font-semibold disabled:opacity-50">Volver sin cerrar</button>
      </div>
    </dialog>
  </section>;
}
