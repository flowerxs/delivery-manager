"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import OperationalPagination from "./OperationalPagination";
import { attachOrderDrag, type DragPhase } from "../../utils/map-order-drag";
import { markKitchenOrderReady } from "../../utils/kitchen-order";
import { createClient } from "../../utils/supabase/client";

import VerificarDireccionDelysoft from "./VerificarDireccionDelysoft";
import GestionarPedido from "./GestionarPedido";

export type PedidoCocinaMapa = {
  id: string; order_number: number; customer_name: string; delivery_address: string;
  delivery_latitude: number | null; delivery_longitude: number | null;
};
export type SugerenciaCocinaMapa = { order: PedidoCocinaMapa; recommendedCourierName: string | null; additionalSeconds: number };

function TarjetaLista({ pedido, disabled, onDrag, onReady, children }: {
  pedido: PedidoCocinaMapa; disabled: boolean; children: ReactNode;
  onDrag: (id: string, phase: DragPhase, x: number, y: number) => void; onReady: (id: string) => void;
}) {
  const button = useRef<HTMLButtonElement>(null);
  const callback = useRef(onDrag);
  useEffect(() => { callback.current = onDrag; }, [onDrag]);
  useEffect(() => {
    if (!button.current || disabled) return;
    return attachOrderDrag(button.current, (phase, x, y) => callback.current(pedido.id, phase, x, y));
  }, [pedido.id, disabled]);
  return <button ref={button} type="button" disabled={disabled} onClick={() => onReady(pedido.id)}
    aria-label={`Marcar listo el pedido ${pedido.order_number}. También podés arrastrarlo al mapa.`}
    className="kitchen-card-action">
    {children}
    <span className="kitchen-ready-button" aria-hidden="true">⠿ <span>Listo ↗</span></span>
  </button>;
}

export default function CocinaMapa({ pedidos, sugerencias, desactualizado, calculando, errorCalculo, onCalcular, onListo, servicio = false }: {
  servicio?: boolean;
  pedidos: PedidoCocinaMapa[]; sugerencias: SugerenciaCocinaMapa[]; desactualizado?: boolean;
  calculando: boolean; errorCalculo: string; onCalcular: () => void;
  onListo: () => Promise<unknown>;
}) {
  const [pagina, setPagina] = useState(0);
  const [abierto, setAbierto] = useState(false);
  const [guardando, setGuardando] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  const [arrastre, setArrastre] = useState<{ id: string; x: number; y: number; sobreMapa: boolean } | null>(null);
  const enviando = useRef(false);
  const origen = useRef<string | null>(null);
  const recomendadas = new Map((desactualizado ? [] : sugerencias).map((s) => [s.order.id, s]));
  const ordenados = [...pedidos].sort((a, b) => Number(recomendadas.has(b.id)) - Number(recomendadas.has(a.id)));
  const totalPaginas = Math.max(1, Math.ceil(ordenados.length / 2));
  const paginaActual = Math.min(pagina, totalPaginas - 1);
  const visibles = ordenados.slice(paginaActual * 2, paginaActual * 2 + 2);
  async function listo(id: string) {
    if (enviando.current || !pedidos.some((p) => p.id === id)) return;
    enviando.current = true; setGuardando(id); setAviso("");
    let guardado = false;
    try {
      await markKitchenOrderReady(createClient(), id);
      guardado = true;
      window.dispatchEvent(new Event("operaciones:actualizar"));
      const actualizado = await onListo();
      setAviso(actualizado === false ? "Pedido listo. Tocá Actualizar para verlo en el mapa." : "Pedido listo para salir.");
    } catch (error) {
      setAviso(guardado ? "Pedido listo. Tocá Actualizar para verlo en el mapa." : error instanceof Error ? error.message : "No se pudo marcar listo.");
    } finally { enviando.current = false; setGuardando(null); }
  }
  function mover(id: string, phase: DragPhase, x: number, y: number) {
    if (phase === "cancelar") { origen.current = null; setArrastre(null); return; }
    if (enviando.current) return;
    if (phase === "inicio") origen.current = id;
    if (origen.current !== id) return;
    const sobreMapa = Boolean(document.elementFromPoint(x, y)?.closest("[data-kitchen-map-drop]"));
    if (phase === "soltar") {
      origen.current = null; setArrastre(null);
      if (sobreMapa) void listo(id);
    } else setArrastre({ id, x, y, sobreMapa });
  }
  useEffect(() => {
    document.documentElement.toggleAttribute("data-kitchen-drag", Boolean(arrastre?.sobreMapa));
    return () => document.documentElement.removeAttribute("data-kitchen-drag");
  }, [arrastre?.sobreMapa]);

  return <section className="kitchen-panel" aria-label="Recomendación y pedidos en cocina" aria-busy={Boolean(guardando)}>
    {servicio ? <div className="service-kitchen-heading"><strong>En cocina</strong><span>{pedidos.length}</span></div> : <button type="button" className="kitchen-panel-toggle" aria-expanded={abierto} aria-controls="cocina-para-mapa" onClick={() => setAbierto(!abierto)}>
      <span><strong>Cocina · {pedidos.length}</strong></span><span aria-hidden="true">{abierto ? "−" : "+"}</span>
    </button>}
    {(servicio || abierto) && <div id="cocina-para-mapa" className="kitchen-panel-content">
      <div className="kitchen-panel-help"><p>Tocá la tarjeta o arrastrala al mapa para marcar el pedido listo.</p><button type="button" disabled={calculando || Boolean(guardando)} onClick={onCalcular}>{calculando ? "Buscando…" : "Recomendar"}</button></div>
      {!servicio && errorCalculo && <p role="alert" className="kitchen-message">{errorCalculo}</p>}
      {!servicio && desactualizado && <p className="kitchen-message">Hay cambios. Tocá Recomendar para comparar las vueltas.</p>}
      {!servicio && !pedidos.length && <p className="kitchen-message">No hay pedidos en cocina.</p>}
      <OperationalPagination alwaysShow={servicio} label="Páginas de cocina" page={paginaActual} total={totalPaginas} onChange={setPagina} />
      <ul className="kitchen-order-strip">{visibles.map((p) => {
        const sugerencia = recomendadas.get(p.id);
        const ubicado = Number.isFinite(p.delivery_latitude) && Number.isFinite(p.delivery_longitude);
        const datos = <span className="kitchen-order-info">
            <strong>#{String(p.order_number).padStart(3, "0")} <span>{p.customer_name}</span></strong><small title={p.delivery_address}>{p.delivery_address}</small>
            {sugerencia && <span className="kitchen-recommendation">{sugerencia.recommendedCourierName ?? "Conviene sumar"} · +{Math.round(sugerencia.additionalSeconds / 60)} min</span>}
        </span>;
        return <li key={p.id} className={`kitchen-order-card kitchen-order-card-actionable ${servicio ? `kitchen-service-card ${ubicado ? "is-located" : ""}` : ""} ${sugerencia ? "is-recommended" : ""}`}>
          {servicio ? <>
            <strong className="service-order-heading">#{String(p.order_number).padStart(3,"0")} <span>{p.customer_name}</span></strong>
            {!ubicado && <VerificarDireccionDelysoft compacto disabled={Boolean(guardando)||Boolean(arrastre)} id={p.id} number={String(p.order_number)} address={p.delivery_address} />}
            <small className="service-order-address" title={p.delivery_address}>{p.delivery_address}</small>
            <TarjetaLista pedido={p} disabled={Boolean(guardando)} onDrag={mover} onReady={id=>void listo(id)}><span className="sr-only">Pedido #{p.order_number}</span></TarjetaLista>
          </> : <TarjetaLista pedido={p} disabled={Boolean(guardando)} onDrag={mover} onReady={(id) => void listo(id)}>{datos}{!ubicado && <small className="block">Ubicación pendiente</small>}</TarjetaLista>}
          {servicio && <div className="kitchen-card-options"><GestionarPedido compacto id={p.id} numero={String(p.order_number)} retira={false} eliminado={false} bloqueado={Boolean(guardando) || Boolean(arrastre)} /></div>}
          {!servicio && guardando === p.id && <span role="status" className="kitchen-message">Marcando listo…</span>}
        </li>;
      })}</ul>
    </div>}
    {servicio ? <p className="service-kitchen-status" role={errorCalculo ? "alert" : "status"} title={errorCalculo || aviso}>{guardando ? "Marcando pedido listo…" : errorCalculo || aviso || (desactualizado ? "Hay cambios. Podés reorganizar las vueltas." : !pedidos.length ? "No hay pedidos en cocina." : "")}</p> : aviso && <p role="status" className="kitchen-message">{aviso}</p>}
    {arrastre && <div className="kitchen-drag-preview" aria-hidden="true" style={{ left: Math.max(8, Math.min(arrastre.x + 14, window.innerWidth - 210)), top: Math.max(8, Math.min(arrastre.y + 14, window.innerHeight - 70)) }}>{arrastre.sobreMapa ? "Soltá para marcar listo" : "Llevá el pedido al mapa"}</div>}
  </section>;
}
