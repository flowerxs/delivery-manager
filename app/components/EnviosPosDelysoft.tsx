"use client";
import {useEffect,useState} from "react";
import {createClient} from "../../utils/supabase/client";
export default function EnviosPosDelysoft(){
 const [message,setMessage]=useState("");
 useEffect(()=>{
  if(process.env.NODE_ENV==="development"&&process.env.NEXT_PUBLIC_LOCAL_SANDBOX==="1")return;
  let stopped=false,busy=false;const controller=new AbortController();
  const refresh=async()=>{
   if(stopped||busy||document.visibilityState!=="visible")return;
   busy=true;
   try{
    const {data}=await createClient().auth.getSession();if(!data.session)return;
    const response=await fetch("/api/delysoft/pos",{method:"POST",headers:{Authorization:"Bearer "+data.session.access_token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(55000)]),cache:"no-store"});
    const result=await response.json();if(stopped)return;
    setMessage(!response.ok?result.error:result.errors?(Array.isArray(result.issues)&&result.issues.length?result.issues.join(" · "):"Hay asignaciones para revisar en Delysoft."):result.pending?result.pending+" asignaciones pendientes de confirmar en Delysoft.":"");
   }catch{if(!stopped)setMessage("No se pudo confirmar las asignaciones en Delysoft. Se volverá a intentar.");}finally{busy=false;}
  };
  void refresh();const timer=setInterval(()=>void refresh(),20000);
  const update=()=>void refresh();window.addEventListener("operaciones:actualizar",update);window.addEventListener("online",update);document.addEventListener("visibilitychange",update);
  return()=>{stopped=true;controller.abort();clearInterval(timer);window.removeEventListener("operaciones:actualizar",update);window.removeEventListener("online",update);document.removeEventListener("visibilitychange",update);};
 },[]);
 return message?<p role="status" className="mx-auto w-full max-w-7xl px-4 py-1 text-xs text-amber-700 dark:text-amber-300">{message}</p>:null;
}
