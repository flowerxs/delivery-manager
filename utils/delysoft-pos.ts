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
 if(age>15*60000 || age< -5*60000) throw new Error("Asignación pendiente: falta una lectura reciente de PC1.");
 const targets=await call<{local:string;cadetes?:{id:number;nombre:string}[]}>("listar_cadetes_delysoft",{local:"MISUSHI_MVD"});
 if(targets.local!=="MISUSHI_MVD" || !Array.isArray(targets.cadetes)) throw new Error("No se pudieron comprobar los destinos de Delysoft.");
 for(const job of jobs as Job[]) {
  const record=async(status:string,message:string|null=null)=>{const {error}=await db.rpc("record_delysoft_pos_status",{p_id:job.id,p_status:status,p_message:message});if(error)throw new Error("No se pudo guardar el estado de la asignación.");};
  const source=snapshot.orders.find(o=>o.id===String(job.source_id));
  if(!source || !Object.hasOwn(source,"sourceCourierId")) {await record("pending","Pendiente de una lectura completa de PC1.");continue;}
  if(job.target_id && source.sourceCourierId===job.target_id && Date.parse(snapshot.capturedAt)>=Date.parse(job.created_at)) {await record("confirmed");continue;}
  const result=await call<{estado?:string}>("resultado_asignacion_delysoft",{local:"MISUSHI_MVD",solicitud_id:job.id});
  if(result.estado!=="no_encontrada") {
   await record(["error","fallida","rechazada"].includes(result.estado??"")?"error":"sending","Pendiente de confirmar la asignación en PC1.");continue;
  }
if(source.cancelled||source.returned||source.creditNote||isDelysoftPickup(source.address,source.modality,source.notes)) {await record("error","El pedido fue cancelado en Delysoft.");continue;}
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
