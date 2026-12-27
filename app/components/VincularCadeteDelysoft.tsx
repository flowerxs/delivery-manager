"use client";
import {useEffect,useRef,useState,type FormEvent} from "react";
import {createClient} from "../../utils/supabase/client";
type Option={id:number;nombre:string};
export default function VincularCadeteDelysoft({cadeteId,nombre,delysoftId,onCambio}:{cadeteId:string;nombre:string;delysoftId:number|null;onCambio:()=>Promise<unknown>}){
 const [open,setOpen]=useState(false),[options,setOptions]=useState<Option[]>([]),[selected,setSelected]=useState(delysoftId?.toString()??"");
 const [loading,setLoading]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState("");const busy=useRef(false);
 useEffect(()=>{
  if(!open)return;let disposed=false;const controller=new AbortController();
  async function load(){
   setLoading(true);setError("");
   try{
    const {data}=await createClient().auth.getSession();if(!data.session)throw new Error("Iniciá sesión.");
    const response=await fetch("/api/delysoft/cadetes",{headers:{Authorization:"Bearer "+data.session.access_token},signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)]),cache:"no-store"});
    const result=await response.json();if(!response.ok)throw new Error(result.error??"No se pudo consultar Delysoft.");
    if(!disposed)setOptions(result.cadetes);
   }catch(failure){if(!disposed)setError(failure instanceof Error?failure.message:"No se pudo consultar Delysoft.");}finally{if(!disposed)setLoading(false);}
  }
  void load();return()=>{disposed=true;controller.abort();};
 },[open]);
 async function save(event:FormEvent){
  event.preventDefault();if(busy.current)return;
  if(selected&&!options.some(option=>String(option.id)===selected)){setError("Elegí un cadete disponible en Delysoft.");return;}
  busy.current=true;setSaving(true);setError("");let committed=false;
  try{
   const {error:failure}=await createClient().rpc("link_courier_delysoft",{p_courier_id:cadeteId,p_expected_id:delysoftId,p_delysoft_courier_id:selected?Number(selected):null});
   if(failure)throw new Error(failure.code==="PGRST202"?"Falta aplicar la actualización de Supabase.":failure.message);
   committed=true;const refreshed=await onCambio();window.dispatchEvent(new Event("operaciones:actualizar"));
   if(refreshed===false)setError("Vinculación guardada. Tocá Actualizar para verla.");else setOpen(false);
  }catch(failure){setError(committed?"Vinculación guardada. Tocá Actualizar para verla.":failure instanceof Error?failure.message:"No se pudo guardar la vinculación.");}
  finally{busy.current=false;setSaving(false);}
 }
 if(!open)return <button type="button" onClick={()=>{setSelected(delysoftId?.toString()??"");setOpen(true);}} className="mt-2 min-h-11 rounded-lg px-2 text-sm font-semibold underline underline-offset-4">{delysoftId?"Cambiar cadete de Delysoft":"Vincular con Delysoft"}</button>;
 return <form onSubmit={event=>void save(event)} className="mt-3 space-y-3 rounded-xl border border-[#D6C6D8] p-3">
  <label className="block text-sm font-semibold">{nombre} en Delysoft<select value={selected} disabled={loading||saving} onChange={event=>setSelected(event.target.value)} className="mt-2 min-h-12 w-full rounded-xl border border-[#D6C6D8] bg-[#FAF7F1] px-3"><option value="">Sin vincular</option>{selected&&!options.some(o=>String(o.id)===selected)&&<option value={selected}>Vinculación actual no disponible</option>}{options.map(option=><option key={option.id} value={option.id}>{option.nombre}</option>)}</select></label>
  <p className="text-xs text-[#765E73]">EFECTIVO y PAGO quedan a este nombre en Delysoft.</p>
  {loading&&<p role="status" className="text-xs">Consultando Delysoft…</p>}{error&&<p role="alert" className="text-sm">{error}</p>}
  <div className="flex gap-2"><button type="submit" disabled={loading||saving} className="min-h-11 rounded-lg bg-[#FF8F7A] px-3 text-sm font-semibold disabled:opacity-50">{saving?"Guardando…":"Guardar vinculación"}</button><button type="button" disabled={saving} onClick={()=>setOpen(false)} className="min-h-11 rounded-lg border border-[#D6C6D8] px-3 text-sm">Cancelar</button></div>
 </form>;
}
