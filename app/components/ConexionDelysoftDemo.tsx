"use client";

import { useRef, useState } from "react";
import { createClient } from "../../utils/supabase/client";
import type { DelysoftDemoOrder } from "../../utils/delysoft-demo";

type DemoResponse = { mode: "demo"; version: string; unchanged: boolean; orders: DelysoftDemoOrder[]; error?: string };
const money = (value: number) => new Intl.NumberFormat("es-UY", { style: "currency", currency: "UYU" }).format(value);

export default function ConexionDelysoftDemo() {
  const [orders, setOrders] = useState<DelysoftDemoOrder[]>([]);
  const [version, setVersion] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const running = useRef(false);

  async function consultar() {
    if (running.current) return;
    running.current = true; setBusy(true); setError(""); setStatus("");
    try {
      const { data: { session } } = await createClient().auth.getSession();
      if (!session?.access_token) throw new Error("Volvé a iniciar sesión con la cuenta del local.");
      const response = await fetch("/api/delysoft/demo", {
        method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify(version ? { version } : {}), signal: AbortSignal.timeout(45000),
      });
      const result = await response.json() as DemoResponse;
      if (!response.ok) throw new Error(result.error || "No se pudo consultar la demo.");
      if (!result.unchanged) setOrders(result.orders);
      setVersion(result.version);
      setStatus(result.unchanged ? "Conexión verificada · sin cambios desde la última consulta" : "Conexión con Delysoft verificada");
    } catch (e) { setError(e instanceof Error ? e.message : "No se pudo consultar la demo."); }
    finally { running.current = false; setBusy(false); }
  }

  return <details className="mb-6 overflow-hidden rounded-2xl border border-[#E8DCE7] bg-[#FFFFFF]">
    <summary className="flex min-h-16 cursor-pointer items-center justify-between gap-3 px-5 py-4 font-bold"><span>Delysoft <span className="ml-2 rounded-full bg-[#B794F4]/20 px-2.5 py-1 text-xs">DEMO</span></span><span aria-hidden="true">⌄</span></summary>
    <div className="space-y-4 border-t border-[#E8DCE7] p-5">
      <div className="flex flex-wrap items-center justify-between gap-4"><p className="max-w-xl text-sm text-[#765E73]">Probá el pedido ficticio 70 y sus modificaciones. Esta prueba no agrega pedidos al turno.</p><button type="button" disabled={busy} onClick={() => void consultar()} className="min-h-12 rounded-xl bg-[#FF8F7A] px-5 py-3 font-bold text-[var(--ronda-plum)] disabled:opacity-50">{busy ? "Conectando…" : version ? "Consultar cambios" : "Probar conexión"}</button></div>
      {status && <p role="status" className="rounded-xl border border-[#B794F4] bg-[#B794F4]/10 p-3 text-sm font-semibold">✓ {status}</p>}
      {error && <p role="alert" className="rounded-xl border border-[#FF8F7A] p-3 text-sm">{error}</p>}
      <div className="grid gap-4 md:grid-cols-2">{orders.map((order) => <article key={order.id} className="min-w-0 rounded-2xl border border-[#E8DCE7] bg-[#FAF7F1] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-bold">Pedido #{order.number}</h3><span className="rounded-full bg-[#B794F4]/20 px-3 py-1 text-xs font-semibold">{order.creditNote ? "Nota de crédito" : order.cancelled ? "Cancelado" : order.returned ? "Devuelto" : "Vigente"} · versión {order.revision}</span></div>
        <p className="mt-3 font-semibold">{order.customer || "Sin nombre de cliente"}</p><p className="mt-1 break-words text-sm text-[#765E73]">{order.address}</p>{order.phone && <p className="mt-1 text-sm text-[#765E73]">{order.phone}</p>}
        <p className="mt-4 text-xl font-bold">{money(order.total)}</p>
        {order.movements.length > 0 && <details className="mt-3 border-t border-[#E8DCE7] pt-2"><summary className="flex min-h-12 cursor-pointer items-center justify-between gap-2 text-sm font-semibold">Ver modificaciones <span aria-hidden="true">⌄</span></summary><ul className="space-y-2">{order.movements.map((movement) => <li key={movement.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E8DCE7] p-3 text-sm"><span>{movement.creditNote ? "Nota de crédito anterior" : `Versión anterior ${movement.revision}`}</span><strong>{money(movement.total)}</strong></li>)}</ul></details>}
      </article>)}</div>
      <p className="text-xs text-[#765E73]">La demo funciona con PC1 apagada. La entrada de pedidos reales requiere conectar el lector de PC1.</p>
    </div>
  </details>;
}
