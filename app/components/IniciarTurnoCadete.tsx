"use client";

import { useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";

const HORARIOS = ["11:30-15:30", "15:00-23:00", "19:30-00:00"];

export default function IniciarTurnoCadete({ cadeteId, nombre, horarioAbierto, posActual, soloPos = false, onCambio }: {
  cadeteId: string; nombre: string; horarioAbierto?: string; posActual?: number | null; soloPos?: boolean; onCambio: () => Promise<unknown>;
}) {
  const [pos, setPos] = useState(posActual?.toString() ?? "");
  const [horario, setHorario] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState("");
  const [mensaje, setMensaje] = useState("");
  const enviando = useRef(false);
  async function iniciar() {
    const elegido = horarioAbierto ?? horario;
    if (enviando.current || !elegido) return;
    enviando.current = true; setOcupado(true); setError(""); setMensaje("");
    let confirmado = false;
    try {
      const { error: fallo } = await createClient().rpc("check_in_courier_with_pos", { p_courier_id: cadeteId, p_shift_code: elegido, p_pos_number: pos ? Number(pos) : null });
      if (fallo) throw new Error(fallo.code === "PGRST202" ? "Falta aplicar la actualización de POS en Supabase. Avisale al administrador." : fallo.message);
      confirmado = true;
      setMensaje(soloPos ? "POS actualizado." : `${nombre} quedó disponible.`);
      const actualizado = await onCambio();
      if (actualizado === false) setMensaje(`${nombre} quedó disponible. Tocá Actualizar para verlo.`);
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (failure) {
      if (confirmado) setMensaje(`${nombre} quedó disponible. Tocá Actualizar para verlo.`);
      else setError(failure instanceof Error ? failure.message : "No se pudo iniciar el turno. Intentá nuevamente.");
    } finally { enviando.current = false; setOcupado(false); }
  }
  return <div className="mt-4 rounded-2xl border border-[#E8DCE7] bg-white p-4">
    {!soloPos && (horarioAbierto ? <p className="mb-3 text-sm text-[#765E73]">Retoma su turno {horarioAbierto.replace("-", " a ")} y conserva sus pedidos y acumulados.</p> : <label className="block text-sm font-semibold text-[#3A0F3D]">Horario de {nombre}<select value={horario} disabled={ocupado} onChange={(event) => setHorario(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#D6C6D8] bg-[#FAF7F1] px-3"><option value="">Elegir horario</option>{HORARIOS.map((item) => <option key={item} value={item}>{item.replace("-", " a ")}</option>)}</select></label>)}
    <label className="mt-3 block text-sm font-semibold text-[#3A0F3D]">POS del cadete<select value={pos} disabled={ocupado} onChange={e => setPos(e.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#D6C6D8] bg-[#FAF7F1] px-3"><option value="">Sin POS</option>{[1,2,3,4,5,6,7].map(n => <option key={n} value={n}>POS {n}</option>)}</select></label>
    <button type="button" disabled={ocupado || !(horarioAbierto ?? horario)} onClick={() => void iniciar()} aria-label={`${horarioAbierto ? "Marcar disponible a" : "Iniciar turno de"} ${nombre}`} className="mt-3 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#FF8F7A] px-4 py-3 font-bold text-[#3A0F3D] disabled:cursor-not-allowed disabled:opacity-50"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m8 5 11 7-11 7z" /></svg>{ocupado ? "Activando…" : soloPos ? "Guardar POS" : horarioAbierto ? "Marcar disponible" : "Iniciar turno"}</button>
    {error && <p role="alert" className="mt-3 text-sm">{error}</p>}
    {mensaje && <p role="status" className="mt-3 text-sm">{mensaje}</p>}
  </div>;
}
