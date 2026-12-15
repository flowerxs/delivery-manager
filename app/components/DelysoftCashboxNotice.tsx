"use client";
import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {createClient} from '../../utils/supabase/client';
import {getCashboxStatus,getServerCashboxStatus,publishCashboxStatus,subscribeCashboxStatus} from '../../utils/delysoft-cashbox-events';
export default function DelysoftCashboxNotice(){
 const box=useSyncExternalStore(subscribeCashboxStatus,getCashboxStatus,getServerCashboxStatus);
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[acceptedToken,setAcceptedToken]=useState<string|null>(null),[error,setError]=useState('');
 const dialog=useRef<HTMLDialogElement>(null),sending=useRef(false),titleId=useId();
 const pending=box?.eventStatus==='pending',summary=box?.summary;
 const accepted=Boolean(summary&&acceptedToken===summary.token);
 useEffect(()=>{const element=dialog.current;if(open&&pending){if(element&&!element.open)element.showModal();}else element?.close();},[open,pending]);
 async function confirm(){
  if(!box?.eventId||!summary||!accepted||sending.current)return;sending.current=true;setBusy(true);setError('');
  try{
   const {data}=await createClient().auth.getSession();if(!data.session)throw new Error('Volvé a iniciar sesión.');
   const response=await fetch('/api/delysoft/cashbox',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+data.session.access_token},body:JSON.stringify({eventId:box.eventId,activityToken:summary.token}),signal:AbortSignal.timeout(55000),cache:'no-store'});
   const result=await response.json();if(result.cashbox)publishCashboxStatus(result.cashbox);
   if(!response.ok)throw new Error(result.error||'No se pudo confirmar el cierre.');
   setOpen(false);window.dispatchEvent(new Event('operaciones:actualizar'));window.dispatchEvent(new Event('delysoft:caja'));
  }catch(failure){setError(failure instanceof Error?failure.message:'No se pudo confirmar el cierre.');}
  finally{sending.current=false;setBusy(false);}
 }
 if(!box)return null;
 return <>
  <div className="cashbox-notice" role={pending?'alert':'status'}>
   <span>{pending?(box.eventKind==='day'?'Delysoft cerró la jornada.':'Delysoft cambió el turno.')+' Hay actividad pendiente: revisá antes de cerrar.':!box.available?box.message:box.state==='cerrada'?'Caja cerrada · la recepción continuará al abrir.':box.changed?'Turno sincronizado con la caja de Delysoft.':box.baseline?'Caja vinculada · se conservaron los datos actuales.':box.state==='abierta'?'Caja '+(box.turn==='mediodia'?'mediodía':'nocturna')+' abierta.':''}</span>
   {pending&&<button type="button" disabled={busy} onClick={()=>{setError('');setAcceptedToken(null);setOpen(true);}}>Revisar cierre</button>}
  </div>
  <dialog ref={dialog} aria-labelledby={titleId} onCancel={event=>{if(busy)event.preventDefault();else setOpen(false);}} className="cashbox-dialog">
   <h2 id={titleId}>{box.eventKind==='day'?'Confirmar cierre de jornada':'Confirmar cambio de turno'}</h2>
   <p>Delysoft informó el cierre. Los pedidos y vueltas siguen en la app hasta que confirmes.</p>
   {summary&&<p><strong>{summary.kitchen} en cocina · {summary.pending} sin entregar · {summary.routes} vueltas activas</strong></p>}
   <p>Se archivarán los pedidos actuales y se quitarán del mapa. {box.eventKind==='day'?'Se finalizarán los turnos de los cadetes; el historial se conserva.':'Los cadetes quedarán no disponibles y conservarán sus turnos y acumulados.'}</p>
   <label><input type="checkbox" checked={accepted} onChange={event=>setAcceptedToken(event.target.checked?summary?.token??null:null)} disabled={busy}/>Confirmo archivar los pedidos pendientes y cerrar.</label>
   {error&&<p role="alert">{error}</p>}
   <div><button type="button" disabled={busy} onClick={()=>setOpen(false)}>Volver sin cerrar</button><button type="button" disabled={busy||!accepted||!summary} onClick={()=>void confirm()}>{busy?'Cerrando…':'Confirmar cierre'}</button></div>
  </dialog>
 </>;
}
