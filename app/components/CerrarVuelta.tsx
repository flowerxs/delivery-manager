"use client";

import { useId, useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";

export default function CerrarVuelta({ rutaId, cadete, pendientes, pedidosIds, onCambio }: {
  rutaId: string; cadete: string; pendientes: number; pedidosIds: string[]; onCambio: () => Promise<unknown>;
}) {
  const [accion, setAccion] = useState<"complete" | "cancel">("complete");
  const [confirmado, setConfirmado] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");
  const [pedidosConfirmados, setPedidosConfirmados] = useState<string[]>([]);
  const dialogo = useRef<HTMLDialogElement>(null);
  const enviando = useRef(false);
  const titulo = useId();
  const cancelar = accion === "cancel";

  function abrir(tipo: "complete" | "cancel") {
    setAccion(tipo); setConfirmado(false); setError(""); setMensaje("");
    setPedidosConfirmados([...pedidosIds]);
    dialogo.current?.showModal();
  }
  async function ejecutar() {
    if (enviando.current || (!cancelar && pendientes > 0 && !confirmado)) return;
    enviando.current = true; setOcupado(true); setError("");
    let guardado = false;
    try {
      const { error: fallo } = await createClient().rpc("close_delivery_route", {
        p_route_id: rutaId, p_action: accion, p_expected_order_ids: pedidosConfirmados, p_confirm_delivered: confirmado,
      });
      if (fallo) throw new Error(fallo.code === "PGRST202"
        ? "Esta función todavía no está habilitada. Falta completar la actualización de la base de datos."
        : fallo.message);
      guardado = true;
      dialogo.current?.close();
      const actualizado = await onCambio();
      if (actualizado === false) setMensaje("La vuelta se cerró. Tocá Actualizar para ver los cambios.");
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (e) {
      if (guardado) setMensaje("La vuelta se cerró. Tocá Actualizar para ver los cambios.");
      else setError(e instanceof Error ? e.message : "No se pudo cerrar la vuelta. Intentá de nuevo.");
    } finally { enviando.current = false; setOcupado(false); }
  }

  return <div className="mt-5 border-t border-[#E8DCE7] pt-4">
    <div className="flex flex-wrap gap-3">
      <button type="button" disabled={ocupado} onClick={() => abrir("complete")} className="min-h-12 flex-1 rounded-xl bg-[#FF8F7A] px-4 py-3 font-bold text-[var(--ronda-plum)] disabled:opacity-50">Finalizar vuelta</button>
      <button type="button" disabled={ocupado} onClick={() => abrir("cancel")} className="min-h-12 flex-1 rounded-xl border border-[#D6C6D8] px-4 py-3 font-semibold disabled:opacity-50">Cancelar vuelta</button>
    </div>
    {mensaje && <p role="status" className="mt-3 text-sm">{mensaje}</p>}
    <dialog ref={dialogo} aria-labelledby={titulo} onCancel={(event) => { if (enviando.current) event.preventDefault(); }} className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF] p-6 text-[#3A0F3D] shadow-xl backdrop:bg-black/60">
      <p className="text-sm text-[#765E73]">{cadete}</p>
      <h3 id={titulo} className="mt-2 text-xl font-bold">{cancelar ? "¿Cancelar esta vuelta?" : "¿Dar la vuelta por finalizada?"}</h3>
      <p className="mt-3 text-sm leading-relaxed text-[#765E73]">{cancelar
        ? `${pendientes} ${pendientes === 1 ? "pedido vuelve a listos" : "pedidos vuelven a listos"} y sus envíos se descuentan del cadete. Los ya entregados se conservan.`
        : pendientes > 0 ? `Todavía hay ${pendientes} ${pendientes === 1 ? "pedido sin marcar como entregado" : "pedidos sin marcar como entregados"}. Al confirmar se marcarán todos entregados.` : "Todos los pedidos están entregados. El cadete quedará libre si sigue disponible en su turno."}</p>
      {!cancelar && pendientes > 0 && <label className="mt-4 flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border border-[#FF8F7A] p-3 text-sm font-semibold"><input type="checkbox" checked={confirmado} disabled={ocupado} onChange={(e) => setConfirmado(e.target.checked)} className="h-6 w-6 shrink-0" />Confirmo que todos los pedidos se entregaron</label>}
      {error && <p role="alert" className="mt-4 rounded-xl border border-[#FF8F7A] p-3 text-sm">{error}</p>}
      <div className="mt-5 flex gap-3"><button type="button" autoFocus disabled={ocupado} onClick={() => dialogo.current?.close()} className="min-h-12 flex-1 rounded-xl border border-[#D6C6D8] px-4 font-semibold disabled:opacity-50">Volver</button><button type="button" disabled={ocupado || (!cancelar && pendientes > 0 && !confirmado)} onClick={() => void ejecutar()} className="min-h-12 flex-1 rounded-xl bg-[#FF8F7A] px-4 py-3 font-bold text-[var(--ronda-plum)] disabled:opacity-50">{ocupado ? "Guardando…" : cancelar ? "Cancelar vuelta" : "Finalizar vuelta"}</button></div>
    </dialog>
  </div>;
}
