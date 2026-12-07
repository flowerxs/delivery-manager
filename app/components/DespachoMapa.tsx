"use client";

import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import MapaInteractivo, { type PuntoMapa } from "./MapaInteractivo";
import DispatchIcon from "./DispatchIcon";
import { createClient } from "../../utils/supabase/client";
import type { DispatchCourier } from "../../utils/dispatch-couriers";
import { isFeasibleTrip, TRIP_COLORS } from "../../utils/trip-groups";
import { olderOrdersLeftBehind } from "../../utils/order-age";

type Pedido = { id: string; order_number: number; customer_name: string; delivery_address: string; delivery_latitude: number | null; delivery_longitude: number | null; zone: string; created_at?: string };
type Cadete = DispatchCourier;
export type PropuestaMapa = { courierId: string | null; stops: { id: string; delivery_latitude?: number | null; delivery_longitude?: number | null }[]; color?: string; label?: string; feasible?: boolean; durationSeconds?: number };
const SIN_PROPUESTAS: PropuestaMapa[] = [];
type Confirmacion = { courierId: string; ids: string[] };

export default function DespachoMapa({ pedidos, cadetes, propuestas = SIN_PROPUESTAS, onAsignado, pedidoEnfocado = null, enfoqueVersion = 0, onCerrarEnfoque, onCalcular, calculando = false, planCalculado = false, errorCalculo = "", sinUbicacion = 0, planDesactualizado = false, panelCocina }: {
  pedidos: Pedido[]; cadetes: Cadete[]; propuestas?: PropuestaMapa[]; onAsignado: () => Promise<unknown>;
  pedidoEnfocado?: Pedido | null; enfoqueVersion?: number; onCerrarEnfoque?: () => void;
  onCalcular?: () => void; calculando?: boolean; planCalculado?: boolean; errorCalculo?: string;
  sinUbicacion?: number;
  planDesactualizado?: boolean;
  panelCocina?: ReactNode;
}) {
  const [seleccion, setSeleccion] = useState<string[]>([]);
  const [cadeteId, setCadeteId] = useState("");
  const [busqueda, setBusqueda] = useState("");
  const [listaAbierta, setListaAbierta] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; tipo: "success" | "error" | "info" } | null>(null);
  const enviando = useRef(false);
  const arrastreIds = useRef<string[]>([]);
  const [arrastre, setArrastre] = useState<{ x: number; y: number; cantidad: number; destino: string | null } | null>(null);
  const [confirmacion, setConfirmacion] = useState<Confirmacion | null>(null);
  const dialogo = useRef<HTMLDialogElement>(null);
  const tituloConfirmacion = useId();
  const listaId = useId();
  useEffect(() => {
    if (confirmacion) dialogo.current?.showModal();
    else dialogo.current?.close();
  }, [confirmacion]);

  const pedidosPorId = useMemo(() => new Map(pedidos.map((p) => [p.id, p])), [pedidos]);
  const grupos = useMemo(() => propuestas.flatMap((propuesta, index) => isFeasibleTrip(propuesta.stops.length) && propuesta.feasible !== false
    ? [{ ...propuesta, color: propuesta.color ?? TRIP_COLORS[index % TRIP_COLORS.length], label: propuesta.label ?? `Vuelta ${index + 1}` }] : []), [propuestas]);
  const gruposPorPedido = useMemo(() => new Map(grupos.flatMap((grupo) => grupo.stops.map((p) => [p.id, grupo] as const))), [grupos]);
  const esperando = pedidos.filter((p) => !gruposPorPedido.has(p.id)).length;
  const elegidos = seleccion.flatMap((id) => { const pedido = pedidosPorId.get(id); return pedido ? [pedido] : []; });
  const ids = elegidos.map((p) => p.id);
  const antiguosSinSeleccionar = olderOrdersLeftBehind(pedidos, ids);
  const antiguosEnConfirmacion = olderOrdersLeftBehind(pedidos, confirmacion?.ids ?? []);
  const seleccionado = cadetes.find((c) => c.id === cadeteId);
  const recomendada = propuestas.find((r) => r.courierId === cadeteId);
  const recomendadosListos = recomendada?.stops.filter((p) => pedidosPorId.has(p.id)) ?? [];
  const coincide = Boolean(recomendada && recomendadosListos.length === ids.length && ids.every((id, i) => recomendadosListos[i]?.id === id));
  const esGrupoRecomendado = (seleccionIds: string[]) => grupos.some((grupo) => {
    const listos = grupo.stops.filter((p) => pedidosPorId.has(p.id));
    return listos.length === seleccionIds.length && seleccionIds.every((id, i) => listos[i]?.id === id);
  });
  const fueraDePropuesta = Boolean((recomendada && !coincide) || (planCalculado && ids.length && !esGrupoRecomendado(ids)));
  const paso = !ids.length ? 0 : !seleccionado ? 1 : 2;
  const puntos = useMemo<PuntoMapa[]>(() => [
    { id: "local", lat: -34.914198, lng: -56.1589803, titulo: "Misushi MVD", color: "#3A0F3D" },
    ...pedidos.filter((p) => Number.isFinite(p.delivery_latitude) && Number.isFinite(p.delivery_longitude)).map((p) => ({
      id: p.id, lat: p.delivery_latitude as number, lng: p.delivery_longitude as number,
      titulo: `Pedido #${p.order_number}`, numeroPedido: p.order_number, detalle: p.delivery_address, seleccionado: seleccion.includes(p.id), destacado: pedidoEnfocado?.id === p.id,
      color: gruposPorPedido.get(p.id)?.color ?? "#667085", grupo: gruposPorPedido.get(p.id)?.label,
    })),
    ...(pedidoEnfocado && !pedidosPorId.has(pedidoEnfocado.id) && Number.isFinite(pedidoEnfocado.delivery_latitude) && Number.isFinite(pedidoEnfocado.delivery_longitude) ? [{
      id: pedidoEnfocado.id, lat: pedidoEnfocado.delivery_latitude as number, lng: pedidoEnfocado.delivery_longitude as number,
      titulo: `Pedido #${pedidoEnfocado.order_number} · En cocina`, numeroPedido: pedidoEnfocado.order_number,
      detalle: pedidoEnfocado.delivery_address, color: "#B794F4", soloVista: true, destacado: true,
    }] : []),
  ], [pedidos, seleccion, pedidoEnfocado, pedidosPorId, gruposPorPedido]);
  const termino = busqueda.trim().toLocaleLowerCase();
  const visibles = pedidos.filter((p) => `${p.order_number} ${p.customer_name} ${p.delivery_address}`.toLocaleLowerCase().includes(termino));
  const mostrarLista = listaAbierta || Boolean(termino);

  function alternar(id: string) {
    if (enviando.current) return;
    setAviso(null);
    setSeleccion((actuales) => {
      const vigentes = actuales.filter((actual) => pedidosPorId.has(actual));
      return vigentes.includes(id) ? vigentes.filter((actual) => actual !== id) : [...vigentes, id];
    });
  }
  async function asignar(destino = cadeteId, pedidosIds = ids) {
    if (enviando.current) return;
    const cadete = cadetes.find((c) => c.id === destino);
    if (!cadete) { setAviso({ tipo: "error", texto: "Este cadete ya no está disponible. Elegí otro." }); return; }
    if (!pedidosIds.length) return;
    if (pedidosIds.some((id) => !pedidosPorId.has(id))) {
      setAviso({ tipo: "error", texto: "Un pedido cambió de estado. Revisá la selección." }); return;
    }
    enviando.current = true; setOcupado(true); setAviso(null);
    let confirmado = false;
    try {
      const { error } = await createClient().rpc("assign_delivery_route", { p_courier_id: cadete.id, p_order_ids: pedidosIds });
      if (error) {
        if (cadete.vuelta && error.message.includes("ya tiene una vuelta activa")) {
          throw new Error("Falta habilitar en Supabase la opción de sumar pedidos a una vuelta. Aplicá add_orders_to_assigned_route.sql.");
        }
        throw new Error(error.message);
      }
      confirmado = true;
      setSeleccion([]); setCadeteId("");
      setAviso({ tipo: "success", texto: `${cadete.vuelta ? "Pedidos sumados a la vuelta de" : "Vuelta asignada a"} ${cadete.full_name || "cadete"} · ${pedidosIds.length} ${pedidosIds.length === 1 ? "pedido" : "pedidos"}` });
      const actualizado = await onAsignado();
      if (actualizado === false) setAviso({ tipo: "info", texto: "Vuelta asignada. Tocá Actualizar para ver los datos nuevos." });
      window.dispatchEvent(new Event("operaciones:actualizar"));
    } catch (error) {
      setAviso({ tipo: confirmado ? "info" : "error", texto: confirmado ? "Vuelta asignada. Tocá Actualizar para ver los datos nuevos." : error instanceof Error ? error.message : "No se pudo asignar. Intentá de nuevo." });
    } finally { enviando.current = false; setOcupado(false); }
  }
  function proponerAsignacion(destino: string, pedidosIds: string[]) {
    if (olderOrdersLeftBehind(pedidos, pedidosIds).length) {
      setConfirmacion({ courierId: destino, ids: pedidosIds });
      return;
    }
    const propuesta = propuestas.find((p) => p.courierId === destino);
    const listos = propuesta?.stops.filter((p) => pedidosPorId.has(p.id));
    const total = pedidosIds.length + (cadetes.find((c) => c.id === destino)?.vuelta?.cantidad ?? 0);
    if (!isFeasibleTrip(total) || (planCalculado && !esGrupoRecomendado(pedidosIds)) || cadetes.find((c) => c.id === destino)?.vuelta || (listos && (listos.length !== pedidosIds.length || pedidosIds.some((id, i) => listos[i]?.id !== id)))) {
      setConfirmacion({ courierId: destino, ids: pedidosIds });
    } else void asignar(destino, pedidosIds);
  }
  function arrastrar(id: string, fase: "inicio" | "mover" | "soltar" | "cancelar", x: number, y: number) {
    if (enviando.current || confirmacion) return;
    if (fase === "inicio") arrastreIds.current = ids.includes(id) ? [...ids] : [id];
    if (fase === "cancelar") { arrastreIds.current = []; setArrastre(null); return; }
    const destino = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-courier-drop]")?.dataset.courierDrop;
    const cadete = cadetes.find((c) => c.id === destino);
    if (fase !== "soltar") {
      setArrastre({ x, y, cantidad: arrastreIds.current.length, destino: cadete?.id ?? null }); return;
    }
    const pedidosIds = [...arrastreIds.current];
    arrastreIds.current = []; setArrastre(null);
    if (!cadete || !pedidosIds.length) return;
    setSeleccion(pedidosIds); setCadeteId(cadete.id); setAviso(null);
    proponerAsignacion(cadete.id, pedidosIds);
  }

  return <section className="dispatch" aria-label="Asignar pedidos desde el mapa" aria-busy={ocupado} data-dragging={Boolean(arrastre)}>
    <header className="dispatch-header">
      <div className="dispatch-heading"><span className="dispatch-heading-icon"><DispatchIcon name="map" /></span><div><h2>Preparar vuelta</h2><p>{pedidos.length} {pedidos.length === 1 ? "pedido listo" : "pedidos listos"} <span aria-hidden="true">·</span> {cadetes.length} {cadetes.length === 1 ? "cadete en el local" : "cadetes en el local"}</p></div></div>
      <ol className="dispatch-steps" aria-label="Pasos para asignar una vuelta">{["Pedidos", "Cadete", "Asignar"].map((nombre, i) => <li key={nombre} className={i < paso ? "is-done" : i === paso ? "is-current" : ""} aria-current={i === paso ? "step" : undefined}><span>{i < paso ? <DispatchIcon name="check" /> : i + 1}</span>{nombre}</li>)}</ol>
    </header>
    <div className="dispatch-workspace">
      <div className="dispatch-map-area">
        <div className="dispatch-toolbar">
          <label className="dispatch-search"><DispatchIcon name="search" /><span className="sr-only">Buscar pedido por número, cliente o dirección</span><input type="search" value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar pedido o dirección" />{busqueda && <button type="button" aria-label="Limpiar búsqueda" onClick={() => setBusqueda("")}><DispatchIcon name="close" /></button>}</label>
          <button type="button" className="dispatch-list-toggle" aria-expanded={mostrarLista} aria-controls={listaId} onClick={() => { setListaAbierta(!mostrarLista); if (mostrarLista) setBusqueda(""); }}><DispatchIcon name={mostrarLista ? "map" : "list"} /><span>{mostrarLista ? "Mapa" : "Lista"}</span></button>
          {onCalcular && <button type="button" onClick={onCalcular} disabled={calculando || ocupado} className="dispatch-list-toggle dispatch-plan-toggle"><DispatchIcon name="map" /><span>{calculando ? "Organizando…" : planCalculado ? "Reorganizar vueltas" : "Organizar vueltas"}</span></button>}
        </div>
        {planCalculado ? <div className="dispatch-trip-legend" aria-label="Vueltas recomendadas por color">{grupos.map((grupo) => <button key={grupo.label} type="button" disabled={ocupado || !grupo.stops.some((p) => pedidosPorId.has(p.id))} onClick={() => { setSeleccion(grupo.stops.filter((p) => pedidosPorId.has(p.id)).map((p) => p.id)); setCadeteId(grupo.courierId && cadetes.some((c) => c.id === grupo.courierId) ? grupo.courierId : ""); setAviso(null); }} aria-label={`Seleccionar ${grupo.label}, ${grupo.stops.length} pedidos`}><span aria-hidden="true" style={{ backgroundColor: grupo.color }} /><strong>{grupo.label}</strong><small>{grupo.stops.length} {grupo.stops.length === 1 ? "pedido" : "pedidos"}{typeof grupo.durationSeconds === "number" ? ` · ${Math.ceil(grupo.durationSeconds / 60)} min` : ""}</small></button>)}{!!esperando && <span className="dispatch-trip-waiting"><span aria-hidden="true" />{esperando} {planDesactualizado ? "por organizar" : "en espera"}</span>}</div> : <p className="dispatch-group-hint">{calculando ? "Calculando las primeras vueltas por color…" : pedidos.length === 0 ? "Las vueltas se calculan cuando hay pedidos listos." : "Organizá las vueltas para ver los grupos por color."}</p>}
        {planDesactualizado && <p role="status" className="dispatch-group-hint">Hay cambios. Los grupos vigentes se conservan; tocá Reorganizar vueltas cuando quieras actualizarlos.</p>}
        {errorCalculo && <p role="alert" className="dispatch-warning m-3">{errorCalculo}</p>}
        {sinUbicacion > 0 && <p role="status" className="dispatch-warning m-3">{sinUbicacion} pedidos quedan en espera sin ubicación. Revisá sus direcciones en Pedidos.</p>}
        <div id={listaId} hidden={!mostrarLista} className="dispatch-order-results">
          {!visibles.length && <p className="dispatch-empty-search">{pedidos.length ? "No hay coincidencias." : "Todavía no hay pedidos listos."}</p>}
          {visibles.map((p) => <button key={p.id} type="button" disabled={ocupado} aria-pressed={ids.includes(p.id)} onClick={() => alternar(p.id)} className={`dispatch-order-option ${ids.includes(p.id) ? "is-selected" : ""}`}><strong style={{ borderLeft: `5px solid ${gruposPorPedido.get(p.id)?.color ?? "#667085"}`, paddingLeft: 7 }}>#{String(p.order_number).padStart(3, "0")}</strong><span><b>{p.customer_name}</b><small>{gruposPorPedido.get(p.id)?.label ?? (planCalculado ? "En espera" : "Sin grupo")} · {p.delivery_address}</small>{(!Number.isFinite(p.delivery_latitude) || !Number.isFinite(p.delivery_longitude)) && <small>Sin punto en mapa</small>}</span><DispatchIcon name={ids.includes(p.id) ? "check" : "order"} /></button>)}
        </div>
        {pedidoEnfocado && <div className="dispatch-focused-order" role="status"><span><strong>Pedido #{pedidoEnfocado.order_number}</strong> · {pedidosPorId.has(pedidoEnfocado.id) ? "Listo para salir" : "En cocina · solo consulta"}</span><button type="button" onClick={onCerrarEnfoque} aria-label="Dejar de destacar el pedido"><DispatchIcon name="close" /></button></div>}
        <div className="dispatch-map-frame" data-kitchen-map-drop>
          <MapaInteractivo puntos={puntos} altura="h-[340px] sm:h-[410px] md:h-[500px]" ajustarAPuntos centrarEnId={pedidoEnfocado?.id} enfoqueVersion={enfoqueVersion} onPuntoClick={alternar} onPedidoArrastre={arrastrar} etiqueta="Mapa de pedidos listos: tocá para seleccionar o arrastrá hacia un cadete" />
          <div className="dispatch-map-hint" aria-hidden="true"><span className={`dispatch-status-dot ${ids.length ? "is-selected" : ""}`} />{arrastre ? "Soltá sobre un cadete" : ids.length ? `${ids.length} ${ids.length === 1 ? "seleccionado" : "seleccionados"} · podés sumar más` : pedidos.length ? "Elegí uno o varios pedidos" : "Los pedidos aparecen al estar listos"}</div>
        </div>
        {panelCocina}
      </div>
      <div className="dispatch-dock">
        <div className="dispatch-selection-title"><h3><DispatchIcon name="order" />Tu vuelta <span className="dispatch-count">{ids.length}</span></h3>{ids.length > 0 && <button type="button" disabled={ocupado} onClick={() => { setSeleccion([]); setAviso(null); }} className="dispatch-clear">Vaciar</button>}</div>
        {!ids.length ? <div className="dispatch-selection-empty"><DispatchIcon name="order" /><span>{pedidos.length ? "Elegí pedidos en el mapa" : "Esperando pedidos listos"}</span></div> : <ol className="dispatch-selected-orders" aria-label="Orden de entrega">{elegidos.map((p, i) => <li key={p.id}><span className="dispatch-stop">{i + 1}</span><div><strong>#{String(p.order_number).padStart(3, "0")} <span>{p.customer_name}</span></strong><small title={p.delivery_address}>{p.delivery_address}</small></div><button type="button" disabled={ocupado} onClick={() => alternar(p.id)} aria-label={`Quitar pedido ${p.order_number}`}><DispatchIcon name="close" /></button></li>)}</ol>}
        <fieldset disabled={ocupado} className="dispatch-couriers"><legend><DispatchIcon name="rider" />Elegí cadete <span className="dispatch-count">{cadetes.length}</span></legend>
          {!cadetes.length ? <div className="dispatch-no-couriers"><DispatchIcon name="rider" /><span>No hay cadetes libres</span><Link href="/cadetes">Ver cadetes <DispatchIcon name="arrow" /></Link></div> : <div className="dispatch-courier-list">{cadetes.map((c) => {
            const nombre = c.full_name || "Cadete";
            const activo = c.id === cadeteId;
            const sobre = arrastre?.destino === c.id;
            return <button key={c.id} type="button" data-courier-drop={c.id} aria-pressed={activo} onClick={() => { setCadeteId(c.id); setAviso(null); }} className={`dispatch-courier ${activo ? "is-selected" : ""} ${sobre ? "is-over" : ""}`}>
              <span className="dispatch-avatar" aria-hidden="true">{nombre.split(/\s+/).slice(0, 2).map((parte) => parte[0]).join("").toLocaleUpperCase()}</span><span className="dispatch-courier-label"><strong>{nombre}</strong><small>{sobre ? c.vuelta ? "Soltá para sumar" : "Soltá para asignar" : arrastre ? "Soltá acá" : <><span className="dispatch-available-dot" />{c.vuelta ? `${c.vuelta.cantidad} ${c.vuelta.cantidad === 1 ? "pedido" : "pedidos"} · en el local` : "Disponible"}</>}</small></span><span className="dispatch-courier-check"><DispatchIcon name={activo || sobre ? "check" : "arrow"} /></span>
            </button>;
          })}</div>}
        </fieldset>
        <div className="dispatch-action-area">
          {antiguosSinSeleccionar.length > 0 && <p role="status" className="dispatch-warning">Quedan pedidos más antiguos: {antiguosSinSeleccionar.slice(0, 3).map((p) => `#${p.order_number}`).join(", ")}{antiguosSinSeleccionar.length > 3 ? ` y ${antiguosSinSeleccionar.length - 3} más` : ""}.</p>}
          {ids.length > 0 && (!isFeasibleTrip(ids.length + (seleccionado?.vuelta?.cantidad ?? 0)) || fueraDePropuesta) && <p className="dispatch-warning">{!isFeasibleTrip(ids.length + (seleccionado?.vuelta?.cantidad ?? 0)) ? `Esta vuelta tendrá ${ids.length + (seleccionado?.vuelta?.cantidad ?? 0)} pedidos. Se recomiendan 3–4.` : "Cambiaste la vuelta recomendada; puede sumar desvíos."}</p>}
          {recomendada && seleccionado && !coincide && <button type="button" disabled={ocupado || !recomendadosListos.length} onClick={() => { setSeleccion(recomendadosListos.map((p) => p.id)); setAviso(null); }} className="dispatch-use-recommendation">Usar recomendación</button>}
          {!pedidos.length && !ocupado ? <Link href="/pedidos" className="dispatch-assign"><span>Ver pedidos<small>Marcalos listos para armar la vuelta</small></span><DispatchIcon name="arrow" /></Link> : <button type="button" disabled={ocupado || !ids.length || !seleccionado} onClick={() => proponerAsignacion(cadeteId, ids)} className="dispatch-assign">{ocupado ? <><span className="dispatch-spinner" />Asignando…</> : <><span>{paso === 0 ? "Elegí uno o varios pedidos" : paso === 1 ? cadetes.length ? "Elegí un cadete" : "Sin cadetes disponibles" : `${seleccionado?.vuelta ? "Sumar" : "Asignar"} ${ids.length === 1 ? "pedido" : `${ids.length} pedidos`}`}{paso === 2 && <small>a {seleccionado?.full_name || "cadete"}</small>}</span><DispatchIcon name={paso === 2 ? "arrow" : paso === 0 ? "order" : "rider"} /></>}</button>}
          {ids.length > 0 && !recomendada && <p className="dispatch-manual-note">Vuelta manual · en el orden elegido</p>}
          {aviso && <p className={`dispatch-feedback is-${aviso.tipo}`} role={aviso.tipo === "error" ? "alert" : "status"}><DispatchIcon name={aviso.tipo === "success" ? "check" : "order"} /><span>{aviso.texto}</span></p>}
        </div>
      </div>
    </div>
    {arrastre && <div aria-hidden="true" className="dispatch-drag-preview" style={{ left: Math.max(8, Math.min(arrastre.x + 14, window.innerWidth - 150)), top: Math.max(8, Math.min(arrastre.y + 14, window.innerHeight - 60)) }}><DispatchIcon name="order" />{arrastre.cantidad} {arrastre.cantidad === 1 ? "pedido" : "pedidos"}</div>}
    <span className="sr-only" role="status">{arrastre ? `${arrastre.cantidad} pedidos. Soltá sobre un cadete disponible o presioná Escape para cancelar.` : ""}</span>
    <dialog ref={dialogo} onCancel={() => setConfirmacion(null)} aria-labelledby={tituloConfirmacion} className="dispatch-dialog">
      <span className="dispatch-dialog-icon"><DispatchIcon name="map" /></span><h3 id={tituloConfirmacion}>{cadetes.find((c) => c.id === confirmacion?.courierId)?.vuelta ? "¿Sumar a esta vuelta?" : "¿Asignar con este recorrido?"}</h3><p>{!isFeasibleTrip((confirmacion?.ids.length ?? 0) + (cadetes.find((c) => c.id === confirmacion?.courierId)?.vuelta?.cantidad ?? 0)) ? `La vuelta tendrá ${(confirmacion?.ids.length ?? 0) + (cadetes.find((c) => c.id === confirmacion?.courierId)?.vuelta?.cantidad ?? 0)} pedidos; se recomiendan 3–4. Podés confirmarla como excepción.` : cadetes.find((c) => c.id === confirmacion?.courierId)?.vuelta ? "Se agregan al final del recorrido actual y pueden sumar desvíos." : "La selección cambia la recomendación y puede sumar desvíos."}</p>
      {antiguosEnConfirmacion.length > 0 && <p className="dispatch-warning">Vas a dejar {antiguosEnConfirmacion.length} {antiguosEnConfirmacion.length === 1 ? "pedido más antiguo" : "pedidos más antiguos"} esperando. Revisá la selección antes de confirmar.</p>}
      <div className="dispatch-dialog-summary"><DispatchIcon name="rider" /><strong>{cadetes.find((c) => c.id === confirmacion?.courierId)?.full_name || "Cadete"}</strong><span>{confirmacion?.ids.length ?? 0} pedidos</span></div>
      <div className="dispatch-dialog-actions"><button type="button" autoFocus onClick={() => setConfirmacion(null)}>Volver</button><button type="button" onClick={() => { const pendiente = confirmacion; setConfirmacion(null); if (pendiente) void asignar(pendiente.courierId, pendiente.ids); }}>{cadetes.find((c) => c.id === confirmacion?.courierId)?.vuelta ? "Sumar pedidos" : "Asignar igual"} <DispatchIcon name="arrow" /></button></div>
    </dialog>
  </section>;
}
