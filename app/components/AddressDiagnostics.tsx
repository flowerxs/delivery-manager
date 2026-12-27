"use client";
import {useCallback,useState} from 'react';
import {createClient} from '../../utils/supabase/client';
import {useOperationalUpdates} from '../../utils/supabase/live-updates';
import type {AddressAttemptTrace} from '../../utils/address-attempt-trace';
type Attempt={id:string;order_number:number;source_id:number;input_address:string;started_at:string;finished_at:string|null;outcome:string;trace:Partial<AddressAttemptTrace>};
const TABLES=['delivery_address_attempts'];
const labels:Record<string,string>={processing:'En proceso',located:'Ubicada y guardada',no_match:'Sin coincidencia segura',provider_error:'Fallo del proveedor',save_rejected:'No se pudo guardar',interrupted:'Intento interrumpido'};
const clock=(value:string)=>new Date(value).toLocaleString('es-UY',{timeZone:'America/Montevideo',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
export default function AddressDiagnostics(){
 const [open,setOpen]=useState(false),[attempts,setAttempts]=useState<Attempt[]>([]),[error,setError]=useState(''),[loaded,setLoaded]=useState(false);
 const load=useCallback(async()=>{
  if(!open)return true;
  try{
   const {data}=await createClient().auth.getSession();if(!data.session)throw new Error('Iniciá sesión con tu cuenta personal.');
   const response=await fetch('/api/supervision/addresses',{headers:{Authorization:'Bearer '+data.session.access_token},cache:'no-store',signal:AbortSignal.timeout(20000)});
   const result=await response.json();if(!response.ok)throw new Error(result.error??'No se pudo consultar el diagnóstico.');
   setAttempts(result.attempts);setLoaded(true);setError('');return true;
  }catch(failure){setError(failure instanceof Error?failure.message:'No se pudo consultar el diagnóstico.');return false;}
 },[open]);
 useOperationalUpdates(load,TABLES);
 return <details className="supervision-card address-diagnostics" onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>Diagnóstico de direcciones <span>Ver el recorrido de cada búsqueda</span></summary>
  {open&&<div className="address-diagnostics-content"><p className="supervision-muted">Últimos 30 intentos automáticos. Esta vista solo lee registros; no vuelve a buscar ni modifica pedidos.</p>
   {error&&<p role="alert" className="supervision-warning">{error}</p>}
   {!loaded&&!error&&<p role="status">Consultando los intentos…</p>}
   {loaded&&!attempts.length&&<p className="supervision-muted">Todavía no hay intentos registrados desde la activación del diagnóstico.</p>}
   {attempts.map(attempt=>{const searches=attempt.trace.searches??[],quotes=attempt.trace.quotes??[];return <details key={attempt.id} className="address-diagnostic-attempt">
    <summary><strong>#{attempt.order_number}</strong><span>{clock(attempt.started_at)}</span><span>{labels[attempt.outcome]??attempt.outcome}</span><span>{searches.length+quotes.length} consultas</span></summary>
    <div className="address-diagnostic-grid"><div><h3>1 · Dirección recibida</h3><p className="supervision-muted">Campo de Delysoft guardado en la app.</p><pre>{JSON.stringify({direccion_entrega:attempt.input_address},null,2)}</pre></div>
    <div><h3>2 · Calle y puerta interpretadas</h3><pre>{attempt.trace.parsedQuery??'No se pudo separar calle y puerta.'}</pre></div>
    <div><h3>3 · Consultas realmente enviadas</h3>{searches.map((search,index)=><div key={index}><code>{search.query}</code>{search.error&&<p>{search.error}</p>}<ul>{search.suggestions?.map((suggestion,i)=><li key={i}>{suggestion.label}<small>{suggestion.sameDoor?'Coincide calle y puerta':'No coincide calle o puerta'}</small></li>)}</ul></div>)}{!searches.length&&<p>Sin consultas registradas al buscador.</p>}</div>
    <div><h3>4 · Ubicación y cobertura</h3>{quotes.map((quote,index)=><p key={index}>{quote.error??quote.label??'Sin dirección confirmada'}<small>{quote.precise?'Precisa':'Sin precisión confirmada'} · {quote.covered?'Con zona':'Sin zona'} · {quote.quoteable?'Cotizable':'Sin cotización'}{typeof quote.fee==='number'?' · Envío $'+quote.fee:''}</small></p>)}{!quotes.length&&<p>No llegó a consultar una ubicación y tarifa.</p>}</div></div>
    <p className="supervision-muted">{labels[attempt.outcome]??attempt.outcome}{attempt.trace.error?' · '+attempt.trace.error:''}{attempt.finished_at?' · Terminó '+clock(attempt.finished_at):''}</p>
   </details>;})}
  </div>}
 </details>;
}
