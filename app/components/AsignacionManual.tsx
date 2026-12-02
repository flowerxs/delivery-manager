"use client";

import { useState } from "react";

type Pedido = { id: string; order_number: number; delivery_address: string; zone: string };
type Cadete = { id: string; full_name: string | null };
type Propuesta = { courierId: string; stops: { id: string }[] };

export default function AsignacionManual({ pedidos, cadetes, propuestas, ocupado, onAsignar }: {
  pedidos: Pedido[]; cadetes: Cadete[]; propuestas: Propuesta[]; ocupado: boolean;
  onAsignar: (courierId: string, orderIds: string[], shiftCode: string) => Promise<void>;
}) {
  const [cadeteId, setCadeteId] = useState("");
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [confirmado, setConfirmado] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [turno, setTurno] = useState("11:30-15:30");
  const ids = seleccion.filter((id) => pedidos.some((p) => p.id === id));
  const disponible = cadetes.some((c) => c.id === cadeteId);
  const recomendada = propuestas.find((p) => p.courierId === cadeteId);
  const coincide = Boolean(recomendada && ids.length === recomendada.stops.length && ids.every((id, i) => recomendada.stops[i]?.id === id));
  // Tie acknowledgement to the exact assignment so external changes invalidate it.
  const firma = `${cadeteId}|${ids.join(",")}|${recomendada?.stops.map((p) => p.id).join(",") ?? "sin-calculo"}`;
  const [firmaConfirmada, setFirmaConfirmada] = useState("");
  const bloqueado = ocupado || enviando;
  return <details className="rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF] p-5 text-[#3A0F3D]">
    <summary className="flex min-h-14 cursor-pointer items-center justify-between gap-3 text-lg font-bold">Armar una vuelta manual <span aria-hidden="true">＋</span></summary>
    <p className="mt-2 text-base text-[#765E73]">Elegí un cadete libre y pedidos listos. La propuesta optimizada está disponible arriba como recomendación.</p>
    <label className="mt-5 block font-semibold" htmlFor="cadete-manual">Cadete para esta vuelta</label>
    <select id="cadete-manual" value={disponible ? cadeteId : ""} disabled={bloqueado} onChange={(e) => { setCadeteId(e.target.value); setConfirmado(false); }} className="mt-2 min-h-14 w-full rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] px-4 text-base">
      <option value="">Elegir cadete disponible</option>{cadetes.map((c) => <option key={c.id} value={c.id}>{c.full_name || "Cadete"}</option>)}
    </select>
    <label className="mt-4 block font-semibold" htmlFor="turno-manual">Turno del cadete si todavía no está abierto</label>
    <select id="turno-manual" value={turno} disabled={bloqueado} onChange={(e) => setTurno(e.target.value)} className="mt-2 min-h-14 w-full rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] px-4 text-base">
      <option value="11:30-15:30">11:30 a 15:30</option><option value="15:00-23:00">15:00 a 23:00</option><option value="19:30-00:00">19:30 a 00:00</option>
    </select>
    <fieldset className="mt-5" disabled={bloqueado}><legend className="font-semibold">Pedidos listos · {ids.length} seleccionados</legend>
      <p className="my-2 text-sm text-[#765E73]">El orden de selección será el orden de entrega.</p>
      {!pedidos.length && <p>No hay pedidos listos.</p>}
      <div className="grid gap-3 md:grid-cols-2">{pedidos.map((p) => <label key={p.id} className="flex min-h-20 cursor-pointer items-center gap-3 rounded-xl border border-[#E8DCE7] bg-[#FAF7F1] p-4">
        <input type="checkbox" checked={ids.includes(p.id)} className="h-6 w-6 shrink-0 accent-[#3A0F3D]" onChange={(e) => { setSeleccion((actual) => e.target.checked ? [...actual.filter((id) => id !== p.id), p.id] : actual.filter((id) => id !== p.id)); setConfirmado(false); }} />
        <span><strong className="block">#{String(p.order_number).padStart(3, "0")}{ids.includes(p.id) ? ` · parada ${ids.indexOf(p.id) + 1}` : ""}</strong><span className="mt-1 block text-base">{p.delivery_address}</span><span className="text-sm text-[#765E73]">{p.zone}</span></span>
      </label>)}</div>
    </fieldset>
    {ids.length > 0 && disponible && !coincide && <div role="status" className="mt-4 rounded-xl border-2 border-[#FF8F7A] p-4">
      <strong>{recomendada ? "Esta selección no coincide con la vuelta recomendada" : "Esta vuelta todavía no tiene una recomendación calculada"}</strong>
      <p className="mt-2">Puede sumar desvíos y demoras. Podés revisar la propuesta optimizada o asignar los pedidos de todas formas.</p>
      <label className="mt-3 flex min-h-14 cursor-pointer items-center gap-3 font-semibold"><input type="checkbox" className="h-6 w-6 shrink-0" checked={confirmado && firmaConfirmada === firma} disabled={bloqueado} onChange={(e) => { setConfirmado(e.target.checked); setFirmaConfirmada(firma); }} />Entiendo el aviso y quiero asignar esta vuelta manual</label>
    </div>}
    {coincide && <p className="mt-4 font-semibold">La selección coincide con la recomendación.</p>}
    <button type="button" disabled={bloqueado || !disponible || !ids.length || (!coincide && (!confirmado || firmaConfirmada !== firma))} onClick={async () => {
      setEnviando(true);
      try { await onAsignar(cadeteId, ids, turno); } finally { setEnviando(false); }
    }} className="mt-5 min-h-14 w-full rounded-xl bg-[#FF8F7A] px-5 py-3 text-base font-bold disabled:opacity-50">{enviando ? "Asignando vuelta…" : "Asignar vuelta al cadete"}</button>
  </details>;
}
