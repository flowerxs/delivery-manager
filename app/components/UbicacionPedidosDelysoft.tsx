"use client";
import {useEffect,useState} from "react";
import {createClient} from "../../utils/supabase/client";
import {registerManualRefresh} from "../../utils/supabase/manual-refresh";
import {startDelysoftLocationReceiver,type LocationStatus} from "../../utils/delysoft-location-receiver";
export default function UbicacionPedidosDelysoft({userId}:{userId:string}){
 const [status,setStatus]=useState<LocationStatus>({});
 useEffect(()=>{
  if(process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_LOCAL_SANDBOX==="1")return;
  const db=createClient();const channel=typeof BroadcastChannel!=="undefined"?new BroadcastChannel("ronda-delysoft-updates"):null;
  const worker=startDelysoftLocationReceiver({userId,getSession:async()=>(await db.auth.getSession()).data.session,fetch,visible:()=>document.visibilityState==="visible",status:setStatus,changed:()=>{window.dispatchEvent(new Event("operaciones:actualizar"));channel?.postMessage("changed");}});
  const unregister=registerManualRefresh(async()=>{worker.resume();return true;});
  window.addEventListener("delysoft:recibido",worker.resume);window.addEventListener("online",worker.resume);document.addEventListener("visibilitychange",worker.resume);
  return()=>{worker.dispose();unregister();channel?.close();window.removeEventListener("delysoft:recibido",worker.resume);window.removeEventListener("online",worker.resume);document.removeEventListener("visibilitychange",worker.resume);};
 },[userId]);
 if(!status.error&&!status.pending)return null;
 const numbers=status.unresolvedNumbers??[];
 return <p role="status" className="delysoft-statusbar mx-auto w-full max-w-7xl px-4 py-1 text-xs">{status.error??(status.hasMore?"Ubicando direcciones: "+status.pending+" pendientes…":status.failed?"Se reintentarán las direcciones pendientes.":"Direcciones pendientes"+(numbers.length?": "+numbers.map(n=>"#"+n).join(", "):""))} · <a className="underline underline-offset-2" href="/pedidos">Ver pedidos</a></p>;
}
