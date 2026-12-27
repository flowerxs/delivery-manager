"use client";

import { useEffect, useId, useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";

type Action = "pickup" | "delivery" | "delete" | "restore";
export default function GestionarPedido({ id, numero, retira, eliminado, bloqueado, compacto = false }: {
  id: string; numero: string; retira: boolean; eliminado: boolean; bloqueado: boolean; compacto?: boolean;
}) {
  const tituloId = useId();
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [accion, setAccion] = useState<Action | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const enviando = useRef(false);
  const dialogo = useRef<HTMLDialogElement>(null);
  const menu = useRef<HTMLDetailsElement>(null);
  useEffect(() => { const dialog = dialogo.current; if (accion || menuAbierto) { if (dialog && !dialog.open) dialog.showModal(); } else dialog?.close(); }, [accion, menuAbierto]);
  async function confirmar() {
    if (!accion || enviando.current) return;
    enviando.current = true; setOcupado(true); setError("");
    try {
      const { error: fallo } = await createClient().rpc("manage_local_order", { p_order_id: id, p_action: accion });
      if (fallo) throw new Error(fallo.code === "PGRST202" ? "Esta opción todavía no está habilitada. Avisale al administrador." : fallo.message);
      setAccion(null);
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (failure) { setError(failure instanceof Error ? failure.message : "No se pudo actualizar el pedido."); }
    finally { enviando.current = false; setOcupado(false); }
  }
  function elegir(value: Action) { if (menu.current) menu.current.open = false; setMenuAbierto(false); setError(""); setAccion(value); }
  const titulo = accion === "pickup" ? "¿Retira en el local?" : accion === "delivery" ? "¿Volver a delivery?" : accion === "delete" ? "¿Eliminar este pedido?" : "¿Restaurar este pedido?";
  return <>
    {eliminado ? <button type="button" disabled={ocupado || bloqueado} onClick={() => elegir("restore")} className="min-h-12 rounded-xl border border-[#B794F4] px-3 font-semibold">Restaurar</button> : compacto ? <button type="button" disabled={ocupado || bloqueado} onClick={() => setMenuAbierto(true)} aria-label={`Opciones del pedido ${numero}`} title="Opciones del pedido" className="service-order-menu-trigger">⋯</button> : <details ref={menu} className="relative"><summary aria-label={`Opciones del pedido ${numero}`} className="flex min-h-12 min-w-12 cursor-pointer list-none items-center justify-center rounded-xl border border-[#D6C6D8] px-3 text-xl" title="Opciones del pedido">⋯</summary><div className="fixed inset-x-4 bottom-24 z-[1200] rounded-2xl sm:absolute sm:inset-x-auto sm:bottom-auto sm:right-0 sm:mt-2 sm:w-56 border border-[#E8DCE7] bg-[#FFFFFF] p-2 shadow-xl"><button type="button" disabled={bloqueado || ocupado} onClick={() => elegir(retira ? "delivery" : "pickup")} className="min-h-12 w-full rounded-xl px-3 text-left text-sm font-semibold disabled:opacity-50">{retira ? "Volver a delivery" : "Retira en el local"}</button><button type="button" disabled={bloqueado || ocupado} onClick={() => elegir("delete")} className="min-h-12 w-full rounded-xl px-3 text-left text-sm font-semibold text-[#A51D2B] disabled:opacity-50">Eliminar pedido</button>{bloqueado && <p className="px-3 pb-2 text-xs">Tiene una vuelta o entrega registrada. Revisala antes de cambiarlo.</p>}</div></details>}
    <dialog ref={dialogo} onCancel={(event) => { if (ocupado) event.preventDefault(); else { setAccion(null); setMenuAbierto(false); } }} aria-labelledby={tituloId} className="m-auto w-[min(420px,calc(100%_-_32px))] rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF] p-6 text-[#3A0F3D] shadow-2xl backdrop:bg-black/60">
      {!accion ? <><h3 id={tituloId} className="text-xl font-bold">Pedido #{numero}</h3><div className="mt-4 grid gap-2"><button type="button" autoFocus disabled={bloqueado || ocupado} onClick={() => elegir(retira ? "delivery" : "pickup")} className="min-h-12 rounded-xl border border-[#D6C6D8] px-3 text-left font-semibold">{retira ? "Volver a delivery" : "Retira en el local / Take away"}</button><button type="button" disabled={bloqueado || ocupado} onClick={() => elegir("delete")} className="min-h-12 rounded-xl border border-[#D6C6D8] px-3 text-left font-semibold text-[#A51D2B]">Eliminar pedido</button><button type="button" onClick={() => setMenuAbierto(false)} className="min-h-12 rounded-xl bg-[#FF8F7A] px-3 font-bold">Volver</button></div></> : <><h3 id={tituloId} className="text-xl font-bold">{titulo}</h3><p className="mt-2 font-semibold">Pedido #{numero}</p>
      <p className="mt-3 text-sm text-[#765E73]">{accion === "pickup" ? "Conserva la dirección y sale del mapa y de las vueltas. No suma envíos a un cadete." : accion === "delivery" ? "Volverá a considerarse para reparto cuando esté listo y tenga ubicación." : accion === "delete" ? "Se retira de esta app; no cancela el pedido en Delysoft. Podés recuperarlo desde Eliminados y no se volverá a importar automáticamente." : "Recupera el pedido con su dirección y tipo de entrega."}</p>
      {error && <p role="alert" className="mt-4 text-sm">{error}</p>}
      <div className="mt-5 flex gap-3"><button type="button" autoFocus disabled={ocupado} onClick={() => setAccion(null)} className="min-h-12 flex-1 rounded-xl border border-[#D6C6D8] px-3 font-semibold">Volver</button><button type="button" disabled={ocupado} onClick={() => void confirmar()} className="min-h-12 flex-1 rounded-xl bg-[#FF8F7A] px-3 font-bold">{ocupado ? "Guardando…" : "Confirmar"}</button></div>
    </>} </dialog>
  </>;
}
