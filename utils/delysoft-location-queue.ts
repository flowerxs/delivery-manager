import type {SupabaseClient} from "@supabase/supabase-js";
import {createAddressAttemptTrace} from "./address-attempt-trace";
import {locateDelysoftAddress} from "./delysoft-address";
type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Pending={source_id:number;orders:{id:string;delysoft_order_number:number;delivery_address:string;status:string;delysoft_point?:{latitude:number;longitude:number}|null}|null};
export type LocationBatch={located:number;pending:number;hasMore:boolean;unresolvedNumbers:number[];failed:number};
/** A separate bounded batch: an import/source timeout must never prevent address retries. */
export async function processDelysoftLocations(db:SupabaseClient,call:Call,resolve:typeof locateDelysoftAddress=locateDelysoftAddress):Promise<LocationBatch>{
 const cutoff=new Date(Date.now()-120000).toISOString();
 const due="location_attempted_at.is.null,location_attempted_at.lt."+cutoff;
 const query=()=>db.from("delysoft_order_imports")
  .select("source_id,location_attempted_at,orders!inner(id,delysoft_order_number,delivery_address,status,delysoft_point)",{count:"exact"})
  .eq("disposition","imported").eq("orders.fulfillment_type","delivery").is("orders.deleted_at",null).eq("orders.delysoft_address_pending",false)
  .or("delivery_latitude.is.null,delivery_longitude.is.null,delivery_fee.is.null,delivery_zone_id.is.null",{referencedTable:"orders"})
  .in("orders.status",["pending","preparing","ready"]);
 const batch=await query().eq("delysoft_location_retry_allowed",true).or(due).order("location_attempted_at",{ascending:true,nullsFirst:true}).order("source_id").limit(3);
 if(batch.error)throw new Error("No se pudo consultar la cola de direcciones.");
 let entries=(batch.data??[]) as unknown as Pending[];
 let located=0,failed=0;
 if(entries.length){
  const {data:claims,error}=await db.rpc("claim_delysoft_location_attempts",{p_source_ids:entries.map(e=>e.source_id)});
  if(error||!Array.isArray(claims))throw new Error("No se pudo registrar el intento de ubicación. Revisá la activación del diagnóstico.");
  const claimed=claims as {source_id:number;attempt_id:string;order_id:string;order_number:number;input_address:string;order_status:string}[];
  const sourcePoints=new Map(entries.map(entry=>[entry.source_id,entry.orders?.delysoft_point]));
  const attempts=new Map(claimed.map(row=>[row.source_id,row.attempt_id]));
  entries=claimed.map(row=>({source_id:row.source_id,orders:{id:row.order_id,delysoft_order_number:row.order_number,delivery_address:row.input_address,status:row.order_status,delysoft_point:sourcePoints.get(row.source_id)}}));
  await Promise.all(entries.map(async entry=>{
   const order=entry.orders;let phase="lookup";
   if(!order){failed++;return;}
   const {trace,call:tracedCall}=createAddressAttemptTrace(order.delivery_address,call);
   let outcome="no_match";
   try{
    const point=await resolve(order.delivery_address,tracedCall);
    if(!point){console.info("[delysoft-location] no precise covered match",{sourceId:entry.source_id,orderNumber:order.delysoft_order_number});return;}
    phase="save";trace.phase=phase;
    const {error}=await db.rpc("locate_delysoft_order",{p_order_id:order.id,p_expected_address:order.delivery_address,p_latitude:order.delysoft_point?.latitude??point.latitude,p_longitude:order.delysoft_point?.longitude??point.longitude,p_zone_id:point.zone.id,p_zone_name:point.zone.name,p_fee:point.zone.fee});
    if(error){outcome="save_rejected";trace.error=error.code;failed++;console.warn("[delysoft-location] save rejected",{sourceId:entry.source_id,orderNumber:order.delysoft_order_number,code:error.code});return;}
    located++;outcome="located";
   }catch(error){outcome=phase==="save"?"save_rejected":"provider_error";trace.error=error instanceof Error?error.message.slice(0,240):"Falló la consulta.";failed++;console.warn("[delysoft-location] attempt failed",{sourceId:entry.source_id,orderNumber:order.delysoft_order_number,phase});}
   finally{
    try{const logged=await db.rpc("record_delivery_address_attempt",{p_id:attempts.get(entry.source_id),p_outcome:outcome,p_trace:trace});if(logged.error)console.warn("[delysoft-location] diagnostic unavailable",{code:logged.error.code});}catch{console.warn("[delysoft-location] diagnostic unavailable");}
   }
  }));
 }
 const [pending,runnable]=await Promise.all([query().order("source_id").limit(10),query().eq("delysoft_location_retry_allowed",true).or(due).limit(1)]);
 if(pending.error||runnable.error)throw new Error("No se pudieron comprobar las direcciones pendientes.");
 const remaining=(pending.data??[]) as unknown as Pending[];
 console.info("[delysoft-location] batch completed",{attempted:entries.length,located,failed,pending:pending.count??remaining.length});
 return {located,failed,pending:pending.count??remaining.length,hasMore:!!runnable.data?.length,unresolvedNumbers:remaining.filter(e=>e.orders&&!runnable.data?.some(r=>r.source_id===e.source_id)).map(e=>e.orders!.delysoft_order_number)};
}
