import {createHash} from "node:crypto";
import type {SupabaseClient} from "@supabase/supabase-js";
import {delysoftAddressContext,withDelysoftAddressContext,delysoftAddressParts,locateDelysoftAddress} from "./delysoft-address";
type Call=(name:string,args:Record<string,unknown>)=>Promise<unknown>;
type Point=NonNullable<Awaited<ReturnType<typeof locateDelysoftAddress>>>;
export function addressMemoryKey(address:string){
 const parts=delysoftAddressParts(address);if(!parts)return null;
 const suffix=" "+parts.number+", Montevideo";
 const name=parts.query.slice(0,-suffix.length).normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g," ").trim().replace(/\s+/g," ");
 return createHash("sha256").update(JSON.stringify(["MISUSHI_MVD",name,parts.number,...(delysoftAddressContext(address).municipality?[delysoftAddressContext(address).municipality]:[])])).digest("hex");
}
export function addressMemoryRecord(original:string,canonical:string|null){
 const source=delysoftAddressParts(original),target=canonical?delysoftAddressParts(canonical,false):null;
 if(!source||!target||source.number!==target.number)return null;
 return {key:addressMemoryKey(original)!,canonicalKey:addressMemoryKey(target.query)!,query:target.query,door:source.number};
}
/** Memory stores a verified search, never coordinates or fees. Every use gets a fresh quote. */
export async function resolveRememberedDelysoftAddress(db:SupabaseClient,address:string,call:Call,resolve:typeof locateDelysoftAddress=locateDelysoftAddress){
 const original=delysoftAddressParts(address);const key=addressMemoryKey(address);
 let canonical:string|null=null;
 if(key){
  try{
   const {data,error}=await db.from("verified_delivery_addresses").select("canonical_query,door,conflicted").eq("memory_key",key).maybeSingle();
   if(error&&!['42P01','PGRST205'].includes(error.code))console.warn("[address-memory] read unavailable",{code:error.code});
   if(!error&&data&&!data.conflicted&&data.door===original?.number&&delysoftAddressParts(data.canonical_query,false)?.number===original?.number)canonical=data.canonical_query;
  }catch{console.warn("[address-memory] read unavailable");}
 }
 let confirmedQuery:string|null=null;
 const pending=new Map<string,Promise<unknown>>();
 const observed:Call=async(name,args)=>{
  const lookupKey=name+JSON.stringify(args);
  if(!pending.has(lookupKey))pending.set(lookupKey,call(name,args));
  const result=await pending.get(lookupKey)!;
  if(name==="cotizar_direccion_envios"){
   const label=(result as {direccion?:{label?:unknown}})?.direccion?.label;
   confirmedQuery=typeof label==="string"?delysoftAddressParts(label,false)?.query??null:null;
  }
  return result;
 };
 if(canonical){const point=await resolve(withDelysoftAddressContext(canonical,address),observed);if(point)return {point,canonicalQuery:confirmedQuery,memoryUsed:true};}
 const point=await resolve(address,observed);
 return {point,canonicalQuery:point?confirmedQuery:null,memoryUsed:false};
}
/** One transaction saves the guarded location and learns only same-door manual confirmations. */
export async function saveVerifiedDelysoftAddress(db:SupabaseClient,id:string,expectedAddress:string,point:Point,canonical:string|null){
 const memory=addressMemoryRecord(expectedAddress,canonical);
 const {error}=await db.rpc("locate_delysoft_order_with_memory",{p_order_id:id,p_expected_address:expectedAddress,p_latitude:point.latitude,p_longitude:point.longitude,p_zone_id:point.zone.id,p_zone_name:point.zone.name,p_fee:point.zone.fee,p_memory_key:memory?.key??null,p_canonical_key:memory?.canonicalKey??null,p_canonical_query:memory?.query??null,p_door:memory?.door??null});
 if(error)throw new Error(error.code==="PGRST202"?"Falta habilitar la memoria de direcciones en Supabase.":"El pedido cambió o no se pudo guardar su ubicación. Actualizá y volvé a verificar.");
}
