"use client";

import { useEffect, useState, type ReactNode } from "react";
import MapaInteractivo, { type PuntoMapa } from "./MapaInteractivo";
import { createClient } from "../../utils/supabase/client";
import { registerManualRefresh } from "../../utils/supabase/manual-refresh";
import { paymentLabel } from "../../utils/order-payments";
import DisponibilidadCadete from "./DisponibilidadCadete";

type Pedido = {
  id: string; order_number: number; customer_name: string; customer_phone: string | null;
  delivery_address: string; delivery_latitude: number | null; delivery_longitude: number | null;
  zone: string; status: string;
};
type Ruta = {
  id: string; courier_id: string; status: string; created_at: string;
  route_orders: { stop_number: number; orders: Pedido | null }[];
};
type Props = {
  rutas: Ruta[]; ocupado: boolean; mensaje: string;
  onIniciar: (ruta: Ruta) => Promise<void>;
  onFinalizar: (ruta: Ruta) => Promise<void>;
  onEntregar: (pedido: Pedido) => Promise<void>;
  gps: (ruta: Ruta) => ReactNode;
};
function paymentText(value: string | undefined) { return value?.startsWith("pos:") ? `POS ${value.slice(4)}` : paymentLabel(value); }
const accion = "flex min-h-14 w-full items-center justify-center gap-3 rounded-2xl px-5 py-4 text-base font-bold disabled:opacity-50";

export default function VueltaCadete({ rutas, ocupado, mensaje, onIniciar, onFinalizar, onEntregar, gps }: Props) {
  const [payments, setPayments] = useState<Record<string, string>>({});
  const [paymentError, setPaymentError] = useState(false);
  const routeIds = rutas.map(route => route.id).sort().join(",");
  const paymentOrderKey = rutas.flatMap(route => route.route_orders.flatMap(stop => stop.orders ? [route.id + "/" + stop.orders.id] : [])).sort().join(",");
  useEffect(() => {
    if (!routeIds) return;
    let disposed = false;
    const refresh = async () => {
    const { data, error } = await createClient().from("order_payment_methods").select("order_id,route_id,method,pos_number").in("route_id", routeIds.split(","));
      if (disposed) return true;
      setPaymentError(Boolean(error));
      setPayments(Object.fromEntries((data ?? []).map(row => [row.route_id + "/" + row.order_id, row.method === "pos" && row.pos_number ? `pos:${row.pos_number}` : row.method])));
      return !error;
    };
    void refresh();
    const unregister = registerManualRefresh(refresh);
    return () => { disposed = true; unregister(); };
  }, [routeIds, paymentOrderKey]);
  const [entregaId, setEntregaId] = useState<string | null>(null);
  const [confirmarId, setConfirmarId] = useState<string | null>(null);
  return (
    <main className="mx-auto w-full max-w-2xl bg-[#FAF7F1] px-4 pb-32 pt-5 text-[#3A0F3D]">
      <div className="mb-5 flex items-center justify-between gap-3">
        <h1 className="text-3xl font-bold tracking-tight">Mi vuelta</h1>
        <span className="rounded-full bg-[#B794F4]/20 px-3 py-2 text-sm font-semibold">Cadete</span>
      </div>
      {mensaje && <p role="status" className="mb-4 rounded-2xl border border-[#FF8F7A] p-4">{mensaje}</p>}
      <DisponibilidadCadete />
      {!rutas.length && <section className="rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF] p-6">
        <h2 className="text-xl font-bold">Todo listo para tu próxima vuelta</h2>
        <p className="mt-3 text-base text-[#765E73]">Cuando el local te asigne pedidos, aparecerán acá automáticamente.</p>
      </section>}
      <div className="space-y-6">{rutas.map((ruta) => {
        const pedidos = [...ruta.route_orders].sort((a, b) => a.stop_number - b.stop_number).flatMap((p) => p.orders ? [p.orders] : []);
        const pendientes = pedidos.filter((p) => p.status !== "delivered");
        const siguiente = pendientes[0];
        const mostrandoEntrega = siguiente && entregaId === siguiente.id;
        const puntos: PuntoMapa[] = [{ id: "local", lat: -34.914198, lng: -56.1589803, titulo: "Misushi MVD · salida y regreso", color: "#3A0F3D" }];
        pendientes.forEach((p) => {
          if (typeof p.delivery_latitude === "number" && typeof p.delivery_longitude === "number") puntos.push({ id: p.id, lat: p.delivery_latitude, lng: p.delivery_longitude, numeroPedido: p.order_number, titulo: `Pedido #${p.order_number}`, detalle: p.delivery_address, color: "#FF8F7A" });
        });
        const destino = siguiente ? (typeof siguiente.delivery_latitude === "number" && typeof siguiente.delivery_longitude === "number" ? `${siguiente.delivery_latitude},${siguiente.delivery_longitude}` : `${siguiente.delivery_address}, Montevideo, Uruguay`) : "";
        return <article key={ruta.id} className="overflow-hidden rounded-3xl border border-[#E8DCE7] bg-[#FFFFFF]">
          <div className="flex items-center justify-between gap-3 px-5 py-4 text-sm">
            <strong>{pedidos.length - pendientes.length} de {pedidos.length} entregados</strong>
            <span className="rounded-full bg-[#B794F4]/20 px-3 py-2 font-semibold">{ruta.status === "assigned" ? "Por salir" : "En vuelta"}</span>
          </div>
          {!mostrandoEntrega && <MapaInteractivo puntos={puntos} altura="h-[34svh] min-h-[240px] max-h-[380px]" ajustarAPuntos etiqueta="Paradas de mi vuelta" />}
          <div className="p-5">
            {siguiente ? <>
              <p className="text-sm font-bold uppercase tracking-wider text-[#765E73]">{mostrandoEntrega ? "Confirmación de entrega" : "Próxima parada"}</p>
              <h2 className="mt-2 break-words text-2xl font-bold leading-tight">{siguiente.delivery_address}</h2>
              <p className="mt-3 text-base">Pedido #{String(siguiente.order_number).padStart(3, "0")} · {siguiente.customer_name}</p>
              <p className="route-payment" role={paymentError ? "status" : undefined}>{paymentError ? "No se pudo consultar el pago. Confirmá con el local." : payments[ruta.id + "/" + siguiente.id] === "paid" ? "PAGO · Ya pagado" : "Pago: " + paymentText(payments[ruta.id + "/" + siguiente.id])}</p>
              <p className="mt-1 text-base text-[#765E73]">{siguiente.zone} · {pendientes.length} {pendientes.length === 1 ? "parada pendiente" : "paradas pendientes"}</p>
              <div className="mt-6 space-y-3">
                {ruta.status === "assigned" ? <button type="button" disabled={ocupado} className={`${accion} bg-[#FF8F7A] text-[#3A0F3D]`} onClick={() => void onIniciar(ruta)}>Iniciar vuelta →</button> : mostrandoEntrega ? <>
                  {siguiente.customer_phone && <a className={`${accion} border-2 border-[#B794F4]`} href={`tel:${siguiente.customer_phone}`}>Llamar al cliente</a>}
                  {confirmarId === siguiente.id ? <div className="rounded-2xl border border-[#FF8F7A] p-4">
                    <p className="mb-3 text-base font-semibold">¿Entregaste el pedido #{siguiente.order_number} al cliente?</p>
                    <button type="button" disabled={ocupado} className={`${accion} bg-[#FF8F7A] text-[#3A0F3D]`} onClick={async () => { await onEntregar(siguiente); setConfirmarId(null); }}>Sí, confirmar entrega</button>
                    <button type="button" disabled={ocupado} className={`${accion} mt-2 border border-[#E8DCE7]`} onClick={() => setConfirmarId(null)}>Cancelar</button>
                  </div> : <button type="button" disabled={ocupado} className={`${accion} bg-[#FF8F7A] text-[#3A0F3D]`} onClick={() => setConfirmarId(siguiente.id)}>✓ Marcar entregado</button>}
                  <button type="button" className={`${accion} border border-[#E8DCE7]`} onClick={() => { setEntregaId(null); setConfirmarId(null); }}>← Volver al mapa</button>
                  <p className="text-sm text-[#765E73]">Confirmá al llegar, con el vehículo detenido.</p>
                </> : <>
                  <a className={`${accion} bg-[#FF8F7A] text-[#3A0F3D]`} href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destino)}&travelmode=driving`} target="_blank" rel="noopener noreferrer">Abrir navegación ↗</a>
                  <button type="button" className={`${accion} border-2 border-[#B794F4]`} onClick={() => setEntregaId(siguiente.id)}>Llegué · ver entrega</button>
                  <p className="text-sm text-[#765E73]">Iniciá la navegación antes de salir. Después, seguí la guía por voz.</p>
                </>}
              </div>
            </> : <>
              <h2 className="text-2xl font-bold">Entregas completas</h2>
              <p className="mt-2 text-base text-[#765E73]">Regresá a Misushi MVD y finalizá la vuelta al llegar.</p>
              <a className={`${accion} mt-4 border-2 border-[#B794F4]`} href="https://www.google.com/maps/dir/?api=1&destination=-34.914198,-56.1589803&travelmode=driving" target="_blank" rel="noopener noreferrer">Navegar al local ↗</a>
              <button type="button" disabled={ocupado || !pedidos.length} className={`${accion} mt-3 bg-[#FF8F7A] text-[#3A0F3D]`} onClick={() => void onFinalizar(ruta)}>Finalizar vuelta</button>
            </>}
            {ruta.status === "on_route" && gps(ruta)}
            <details className="mt-5 border-t border-[#E8DCE7] pt-3">
              <summary className="flex min-h-14 cursor-pointer items-center text-base font-semibold">Ver todas las paradas ({pedidos.length})</summary>
              <ol className="space-y-3">{pedidos.map((p, i) => <li key={p.id} className="rounded-xl bg-[#FAF7F1] p-4 text-base"><strong>{i + 1}. {p.delivery_address}</strong><p className="mt-1 text-sm text-[#765E73]">#{p.order_number} · {p.status === "delivered" ? "Entregado" : "Pendiente"} · {paymentLabel(payments[ruta.id + "/" + p.id])}</p></li>)}</ol>
            </details>
          </div>
        </article>;
      })}</div>
    </main>
  );
}
