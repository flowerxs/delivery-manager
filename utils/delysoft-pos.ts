import type { SupabaseClient } from "@supabase/supabase-js";
import {resolveDelysoftDestination} from "./delysoft-assignment-target";
import {isDelysoftPickup} from "./delysoft-demo";
import type { LiveSnapshot } from "./delysoft-live";
type Call = <T>(name: string,args: Record<string,unknown>) => Promise<T>;
type Job = { id:string;source_id:number;source_revision:number;pos_number:number|null;method:string;destination_courier_id:number|null;created_at:string;payload:Record<string,unknown>|null;target_id:number|null };
/** Only committed payment assignments are eligible. No browser-supplied destinations or order IDs. */
export async function deliverDelysoftPos(db: SupabaseClient, call: Call, read: () => Promise<LiveSnapshot>) {
 const {data:jobs,error}=await db.from("delysoft_pos_assignments").select("*").in("status",["pending","sending"]).order("attempted_at",{ascending:true,nullsFirst:true}).order("created_at").limit(3);
 if(error) { if(["42P01","PGRST205"].includes(error.code)) return; throw new Error("No se pudo consultar la cola de asignaciones."); }
 if(!jobs?.length) return;
 const snapshot=await read();
 const age=Date.now()-Date.parse(snapshot.capturedAt);
 if(!Number.isFinite(age) || age>15*60000 || age< -5*60000) throw new Error("Asignación pendiente: falta una lectura reciente de PC1.");
 const targets=await call<{local:string;cadetes?:{id:number;nombre:string}[]}>("listar_cadetes_delysoft",{local:"MISUSHI_MVD"});
 if(targets.local!=="MISUSHI_MVD" || !Array.isArray(targets.cadetes)) throw new Error("No se pudieron comprobar los destinos de Delysoft.");
 for(const job of jobs as Job[]) {
  const record=async(status:string,message:string|null=null)=>{const {error}=await db.rpc("record_delysoft_pos_status",{p_id:job.id,p_status:status,p_message:message});if(error)throw new Error("No se pudo guardar el estado de la asignación.");};
  const exact=snapshot.orders.find(o=>o.id===String(job.source_id));
  const successors=exact?[]:snapshot.orders.filter(o=>o.previousSourceIds?.includes(String(job.source_id)));
  if(successors.length>1){await record("error","La edición del pedido tiene más de una coincidencia en PC1. Revisá su asignación.");continue;}
  const source=exact??successors[0];
  if(!source || !Object.hasOwn(source,"sourceCourierId")) {await record("pending","Pendiente de una lectura completa de PC1.");continue;}
  if(source.cancelled||source.returned||source.creditNote||isDelysoftPickup(source.address,source.modality,source.notes)) {await record("error","El pedido fue cancelado o pasó a retiro en Delysoft.");continue;}
  const expected=resolveDelysoftDestination(job,targets.cadetes);
  const target=job.target_id??expected?.id;
  if(target && expected?.id===target && source.sourceCourierId===target && Date.parse(snapshot.capturedAt)>=Date.parse(job.created_at)) {
   await record("confirmed",source.id!==String(job.source_id)?"Confirmado en la edición de Delysoft, ID "+source.id+" · destino "+target:null);continue;
  }
  if(source.id!==String(job.source_id)){
   await record("error","El pedido fue editado en Delysoft y su destino no coincide. Revisá la asignación; no se reenvió al comprobante anterior.");continue;
  }
  const result=await call<{estado?:string;resultados?:{pedido_id?:number;estado?:string}[]}>("resultado_asignacion_delysoft",{local:"MISUSHI_MVD",solicitud_id:job.id});
  if(result.estado!=="no_encontrada") {
   const entries=Array.isArray(result.resultados)?result.resultados:[];
   const item=entries.find(entry=>entry.pedido_id===job.source_id);
   if(item?.estado==="cambio_en_pos") {
    const current=targets.cadetes.find(t=>t.id===source.sourceCourierId)?.nombre??"sin destino";
    await record("error","Delysoft informa un cambio en el pedido: figura en "+current+" y la app esperaba "+(expected?.nombre??"otro destino")+". Revisá el pago antes de reenviar.");continue;
   }
   const terminal=["error","fallida","rechazada","cancelada","cancelado"].includes(result.estado??"")
    || entries.some(entry=>entry.pedido_id===job.source_id&&["error","fallida","rechazada","no_encontrado","cancelado"].includes(entry.estado??""));
   await record(terminal?"error":"sending",terminal?"Delysoft no pudo aplicar la asignación. Revisá el pedido antes de reenviar.":"Pendiente de confirmar la asignación en PC1.");continue;
  }
  const destination=resolveDelysoftDestination(job,targets.cadetes);
  if(job.payload && (!destination || destination.id!==job.target_id)) {await record("error","El destino de pago cambió en Delysoft. Revisalo.");continue;}
  if(!job.payload) {
   if(!destination) {await record("error","El destino de pago o el cadete vinculado no está disponible en Delysoft.");continue;}
   const {data:prepared,error}=await db.rpc("prepare_delysoft_pos_assignment",{p_id:job.id,p_target:destination.id,p_revision:source.revision,p_current:source.sourceCourierId});
   if(error)throw new Error("No se pudo preparar la asignación en Delysoft.");if(!prepared)continue;
   const {data:persisted,error:reloadError}=await db.from("delysoft_pos_assignments").select("payload").eq("id",job.id).single();
   if(reloadError||!persisted?.payload)throw new Error("No se pudo recuperar la asignación guardada.");
   job.payload=persisted.payload;
  }
  // Once a request exists remotely, only poll it. Ambiguous network failures retry this same UUID/payload.
  const {data:valid,error:validError}=await db.rpc("prepare_delysoft_pos_assignment",{p_id:job.id,p_target:job.target_id??destination?.id,p_revision:source.revision,p_current:source.sourceCourierId});
  if(validError)throw new Error("No se pudo comprobar la vuelta antes de enviar.");if(!valid)continue;
  await call("asignar_cadete_delysoft",job.payload!);
  await record("sending","Enviado; pendiente de confirmar en PC1.");
 }
}
