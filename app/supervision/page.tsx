"use client";
import {useCallback,useMemo,useState} from 'react';
import Link from 'next/link';
import AddressDiagnostics from '../components/AddressDiagnostics';
import MapaInteractivo from '../components/MapaInteractivo';
import {createClient} from '../../utils/supabase/client';
import {useOperationalUpdates} from '../../utils/supabase/live-updates';
import {SUPERVISION_TABLES} from '../../utils/supervision-access';
import {paymentLabel} from '../../utils/order-payments';
import {supervisionOrderNumber,supervisionPoints,supervisionStatus,supervisionRouteColor,supervisionDispatchTiming,supervisionDispatchSummary,formatDispatchWait,type SupervisionSnapshot} from '../../utils/supervision-view';
const money=new Intl.NumberFormat('es-UY',{style:'currency',currency:'UYU',maximumFractionDigits:0});
const time=(date:string|null|undefined)=>date?new Date(date).toLocaleTimeString('es-UY',{timeZone:'America/Montevideo',hour:'2-digit',minute:'2-digit'}):'Sin datos';
export default function SupervisionPage(){
 const [data,setData]=useState<SupervisionSnapshot|null>(null),[error,setError]=useState(''),[denied,setDenied]=useState(false),[filter,setFilter]=useState('all'),[focus,setFocus]=useState<string|null>(null),[focusVersion,setFocusVersion]=useState(0);
 const refresh=useCallback(async()=>{
  try{
   const {data:auth}=await createClient().auth.getSession();if(!auth.session)throw new Error('Iniciá sesión con tu usuario personal.');
   const response=await fetch('/api/supervision',{headers:{Authorization:'Bearer '+auth.session.access_token},cache:'no-store',signal:AbortSignal.timeout(20000)});
   const snapshot=await response.json();if(!response.ok){setDenied(response.status===401||response.status===403);if(response.status===401||response.status===403)setData(null);throw new Error(snapshot.error??'No se pudieron consultar los datos.');}
   setData(snapshot);setDenied(false);setError('');return true;
  }catch(failure){setError(failure instanceof Error?failure.message:'No se pudo actualizar la vista.');return false;}
 },[]);
 useOperationalUpdates(refresh,SUPERVISION_TABLES);
 const points=useMemo(()=>data?supervisionPoints(data):[],[data]);
 if(denied)return <main className="supervision-page"><section className="supervision-card" role="alert"><h1>Supervisión personal</h1><p>{error}</p><p>La cuenta compartida del local no puede abrir esta vista.</p><Link className="underline" href="/login?next=/supervision">Ingresar con mi cuenta personal</Link></section></main>;
 if(!data)return <main className="supervision-page"><p role={error?'alert':'status'}>{error||'Consultando el estado del local…'}</p></main>;
 const counts=[['Cocina',data.orders.filter(o=>['pending','preparing'].includes(o.status)).length],['Listos',data.orders.filter(o=>o.status==='ready').length],['En vuelta',data.orders.filter(o=>['assigned','on_route'].includes(o.status)).length],['Entregados',data.orders.filter(o=>o.status==='delivered').length]];
 const dispatchTimes=supervisionDispatchSummary(data.orders,data.observedAt);
 const orders=data.orders.filter(o=>filter==='all'||(filter==='kitchen'?['pending','preparing'].includes(o.status):filter==='trip'?['assigned','on_route'].includes(o.status):o.status===filter));
 return <main className="supervision-page">
  <header className="supervision-title"><div><p className="supervision-eyebrow">VISTA PERSONAL · SOLO LECTURA</p><h1>El local, en vivo</h1><p>Actualizado {time(data.observedAt)} · Cambios del local y actualización manual.</p></div><span className="supervision-lock">◉ Sin acciones operativas</span></header>
  {error&&<p role="alert" className="supervision-warning">{error} · Se conserva la última lectura de las {time(data.observedAt)}.</p>}
  <section className="supervision-stats" aria-label="Resumen de pedidos">{counts.map(([label,count])=><div className="supervision-card" key={label}><span>{label}</span><strong>{count}</strong></div>)}</section>
  <section className="supervision-timing-stats" aria-label="Tiempo desde listo hasta asignación">
   <div className="supervision-card"><span>Promedio listo → asignado</span><strong>{formatDispatchWait(dispatchTimes.averageMilliseconds)}</strong><small>{dispatchTimes.assignedCount} pedidos con tiempo registrado</small></div>
   <div className="supervision-card"><span>Mayor espera entre los listos</span><strong>{dispatchTimes.waitingCount?formatDispatchWait(dispatchTimes.longestWaitMilliseconds):'Sin espera registrada'}</strong><small>Según la lectura de las {time(data.observedAt)}</small></div>
  </section>
  <div className="supervision-layout"><section id="mapa" className="supervision-card supervision-map"><div className="supervision-section-title"><h2>Mapa del servicio</h2><span>{points.length} ubicaciones visibles</span></div><MapaInteractivo puntos={points} altura="clamp(280px, 49svh, 520px)" ajustarAPuntos etiqueta="Mapa de supervisión, solo lectura" centrarEnId={focus} enfoqueVersion={focusVersion}/><p className="supervision-muted">Coral: listos · Lavanda: cocina · Otros colores: vueltas asignadas. Las entregas terminadas salen del mapa.</p></section>
  <section id="cadetes" className="supervision-card"><div className="supervision-section-title"><h2>Cadetes</h2><span>{data.shifts.length} turnos abiertos</span></div><div className="supervision-couriers">{data.shifts.map(shift=>{
   const courier=data.couriers.find(c=>c.id===shift.courier_id),routes=data.routes.filter(r=>r.courier_id===shift.courier_id);const active=routes.some(r=>r.status==='on_route');
   return <article key={shift.id}><div className="supervision-courier-title"><strong>{courier?.full_name??'Cadete'}</strong><span className="supervision-chip">{active?'En reparto':routes.length?'Armando vuelta':shift.is_available?'Disponible':'No disponible'}</span></div><p>{shift.shift_code.replace('-',' a ')} · {shift.pos_number?'POS '+shift.pos_number:'Sin POS'}</p><p>{shift.assigned_order_count} pedidos · {money.format(Number(shift.delivery_fee_total))} en envíos</p>{active&&<p>{points.some(p=>p.id==='courier:'+shift.courier_id)?'Ubicación compartida reciente':'Sin ubicación compartida reciente'}</p>}{routes.map(route=>{const stops=route.route_orders.map(stop=>data.orders.find(o=>o.id===stop.order_id)).filter(Boolean);return <p key={route.id} className="supervision-trip" style={{borderLeftColor:supervisionRouteColor(route.id)}}>{supervisionStatus(route.status)} · {stops.map(order=>'#'+supervisionOrderNumber(order!)).join(' · ')||'Sin pedidos visibles'}</p>;})}</article>;
  })}{!data.shifts.length&&<p className="supervision-muted">Todavía no hay cadetes con turno abierto.</p>}</div></section></div>
  <section id="pedidos" className="supervision-card"><div className="supervision-section-title"><h2>Pedidos</h2><label>Mostrar<select value={filter} onChange={event=>setFilter(event.target.value)}><option value="all">Todos</option><option value="kitchen">Cocina</option><option value="ready">Listos</option><option value="trip">En vuelta</option><option value="delivered">Entregados</option></select></label></div><div className="supervision-table-scroll"><table><thead><tr><th>Pedido</th><th>Dirección</th><th>Estado</th><th>Cadete</th><th>Pago</th><th>Ingresó</th><th>Listo → asignado</th></tr></thead><tbody>{orders.map(order=>{
   const route=data.routes.find(r=>r.route_orders.some(s=>s.order_id===order.id)),courier=data.couriers.find(c=>c.id===route?.courier_id),payment=data.payments.find(p=>p.order_id===order.id),located=points.some(p=>p.id===order.id),timing=supervisionDispatchTiming(order,data.observedAt);
   return <tr key={order.id}><td><strong>#{supervisionOrderNumber(order)}</strong></td><td>{located?<a href="#mapa" onClick={()=>{setFocus(order.id);setFocusVersion(v=>v+1)}}>{order.delivery_address}</a>:order.delivery_address}<small>{order.fulfillment_type==='pickup'?'Retira en local':!Number.isFinite(order.delivery_latitude)?'Sin ubicación guardada':order.delivery_fee==null?'Sin tarifa':money.format(order.delivery_fee)+' de envío'}</small></td><td><span className="supervision-chip">{supervisionStatus(order.status)}</span></td><td>{courier?.full_name??'—'}</td><td>{payment?.method==='pos'&&payment.pos_number?'POS '+payment.pos_number:paymentLabel(payment?.method)}</td><td>{time(order.created_at)}</td><td className="supervision-timing-cell">{timing.kind==='not_ready'?'—':<><strong>{formatDispatchWait(timing.milliseconds)}{timing.kind==='waiting'?' esperando':''}</strong>{timing.readyAt&&<small>Listo {time(timing.readyAt)}{timing.assignedAt?' · Asignado '+time(timing.assignedAt):''}</small>}</>}</td></tr>;
  })}</tbody></table>{!orders.length&&<p className="supervision-muted">No hay pedidos en este estado.</p>}</div></section>
  <AddressDiagnostics />
  <footer className="supervision-footer"><p>La espera se mide desde que se marca Listo hasta que se asigna al cadete. Los pedidos anteriores a activar el registro pueden aparecer sin hora registrada. Asignado no confirma la salida del local.</p><p>Delysoft: {data.source?.enabled?'recepción habilitada':'recepción deshabilitada'} · Última lectura {time(data.source?.captured_at)}</p><p>Asignaciones pendientes de confirmar: {data.assignments.pending}{data.assignments.errors?' · '+data.assignments.errors+' para revisar':''}</p><p>Esta vista no importa pedidos, no busca direcciones, no asigna vueltas ni comparte tu ubicación.</p></footer>
 </main>;
}
