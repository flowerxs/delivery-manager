import type {SupabaseClient} from "@supabase/supabase-js";
import {locateDelysoftAddress} from "./delysoft-address";
type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Pending={source_id:number;orders:{id:string;delysoft_order_number:number;delivery_address:string;status:string}|null};
export type LocationBatch={located:number;pending:number;hasMore:boolean;unresolvedNumbers:number[];failed:number};
/** A separate bounded batch: an import/source timeout must never prevent address retries. */
export async function processDelysoftLocations(db:SupabaseClient,call:Call,resolve:typeof locateDelysoftAddress=locateDelysoftAddress):Promise<LocationBatch>{
 const cutoff=new Date(Date.now()-120000).toISOString();
 const due="location_attempted_at.is.null,location_attempted_at.lt."+cutoff;
 const query=()=>db.from("delysoft_order_imports")
  .select("source_id,location_attempted_at,orders!inner(id,delysoft_order_number,delivery_address,status)",{count:"exact"})
  .eq("disposition","imported").eq("orders.fulfillment_type","delivery").is("orders.deleted_at",null)
  .or("delivery_latitude.is.null,delivery_longitude.is.null,delivery_fee.is.null,delivery_zone_id.is.null",{referencedTable:"orders"})
  .in("orders.status",["pending","preparing","ready"]);
 const batch=await query().or(due).order("location_attempted_at",{ascending:true,nullsFirst:true}).order("source_id").limit(3);
 if(batch.error)throw new Error("No se pudo consultar la cola de direcciones.");
 const entries=(batch.data??[]) as unknown as Pending[];
 let located=0,failed=0;
 if(entries.length){
  const {error}=await db.rpc("mark_delysoft_location_attempts",{p_source_ids:entries.map(e=>e.source_id)});
  if(error)throw new Error("No se pudo registrar el intento de ubicación.");
  await Promise.all(entries.map(async entry=>{
   const order=entry.orders;let phase="lookup";
   if(!order){failed++;return;}
   try{
    const point=await resolve(order.delivery_address,call);
    if(!point){console.info("[delysoft-location] no precise covered match",{sourceId:entry.source_id,orderNumber:order.delysoft_order_number});return;}
    phase="save";
    const {error}=await db.rpc("locate_delysoft_order",{p_order_id:order.id,p_expected_address:order.delivery_address,p_latitude:point.latitude,p_longitude:point.longitude,p_zone_id:point.zone.id,p_zone_name:point.zone.name,p_fee:point.zone.fee});
    if(error){failed++;console.warn("[delysoft-location] save rejected",{sourceId:entry.source_id,orderNumber:order.delysoft_order_number,code:error.code});return;}
    located++;
   }catch{failed++;console.warn("[delysoft-location] attempt failed",{sourceId:entry.source_id,orderNumber:order.delysoft_order_number,phase});}
  }));
 }
 const [pending,runnable]=await Promise.all([query().order("source_id").limit(10),query().or(due).limit(1)]);
 if(pending.error||runnable.error)throw new Error("No se pudieron comprobar las direcciones pendientes.");
 const remaining=(pending.data??[]) as unknown as Pending[];
 console.info("[delysoft-location] batch completed",{attempted:entries.length,located,failed,pending:pending.count??remaining.length});
 return {located,failed,pending:pending.count??remaining.length,hasMore:!!runnable.data?.length,unresolvedNumbers:remaining.filter(e=>e.orders&&!runnable.data?.some(r=>r.source_id===e.source_id)).map(e=>e.orders!.delysoft_order_number)};
}
