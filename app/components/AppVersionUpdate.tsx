"use client";
import {useEffect,useState} from 'react';
import {isAppVersion,mayApplyVersionUpdate,observeOperationalRequests,VersionCandidate,SERVICE_RESUME_KEY,VERSION_RELOAD_KEY} from '../../utils/app-version';
type Control=HTMLInputElement|HTMLSelectElement|HTMLTextAreaElement;
const isControl=(target:EventTarget|null):target is Control=>target instanceof HTMLInputElement||target instanceof HTMLSelectElement||target instanceof HTMLTextAreaElement;
const controlValue=(control:Control)=>control instanceof HTMLInputElement&&['checkbox','radio'].includes(control.type)?String(control.checked):control.value;
const BLOCKERS='dialog[open],[aria-modal="true"]:not(.service-mode),[aria-busy="true"],[data-dragging="true"],[data-version-update-blocked="true"]';
export default function AppVersionUpdate(){
 const [pending,setPending]=useState(false);
 useEffect(()=>{
  const current=process.env.NEXT_PUBLIC_APP_VERSION;
  if(process.env.NODE_ENV!=='production'||!isAppVersion(current))return;
  let disposed=false,checking=false,reloading=false,lastInteraction=Date.now();
  const pointers=new Set<number>(),dirty=new Map<Control,string>(),baseline=new WeakMap<Control,string>();
  const versions=new VersionCandidate(current),controller=new AbortController();
  const observer=observeOperationalRequests(window,new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).origin);
  const interact=()=>{lastInteraction=Date.now();};
  const down=(event:PointerEvent)=>{pointers.add(event.pointerId);interact();};
  const up=(event:PointerEvent)=>{pointers.delete(event.pointerId);interact();};
  const blur=()=>{pointers.clear();interact();};
  const focus=(event:FocusEvent)=>{if(isControl(event.target)&&!baseline.has(event.target))baseline.set(event.target,controlValue(event.target));};
  const edit=(event:Event)=>{
   interact();if(!isControl(event.target)||!event.target.form)return;
   const control=event.target,initial=baseline.get(control)??(control instanceof HTMLSelectElement?'':control.defaultValue);
   if(controlValue(control)===initial)dirty.delete(control);else dirty.set(control,initial);
  };
  async function check(){
   if(disposed||checking||document.visibilityState!=='visible'||!navigator.onLine)return;
   checking=true;
   try{
    const response=await fetch('/api/app-version',{cache:'no-store',credentials:'same-origin',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)])});
    if(!response.ok)throw new Error('Version unavailable');
    const result=await response.json();if(disposed)return;
    versions.observe(result.version,Date.now());setPending(isAppVersion(result.version)&&result.version!==current);
   }catch{versions.clear();if(!disposed)setPending(false);}
   finally{checking=false;}
  }
  function apply(){
   if(disposed||reloading)return;
   const now=Date.now(),version=versions.ready(now);if(!version)return;
   for(const [control,initial]of dirty)if(!control.isConnected||controlValue(control)===initial)dirty.delete(control);
   const active=document.activeElement;
   if(!mayApplyVersionUpdate({...observer.state(),visible:document.visibilityState==='visible',online:navigator.onLine,lastInteraction,pointerDown:pointers.size>0,blocked:Boolean(document.querySelector(BLOCKERS))||isControl(active),dirty:dirty.size>0},now))return;
   try{
    // At most one attempt per target version: stale proxies cannot create reload loops.
    if(sessionStorage.getItem(VERSION_RELOAD_KEY)===version)return;
    sessionStorage.setItem(VERSION_RELOAD_KEY,version);
    if(document.querySelector('.service-mode.is-active'))sessionStorage.setItem(SERVICE_RESUME_KEY,window.location.pathname);
   }catch{return;}
   reloading=true;window.location.reload();
  }
  document.addEventListener('pointerdown',down,true);document.addEventListener('pointerup',up,true);document.addEventListener('pointercancel',up,true);
  document.addEventListener('wheel',interact,{capture:true,passive:true});document.addEventListener('scroll',interact,{capture:true,passive:true});
  document.addEventListener('keydown',interact,true);document.addEventListener('input',edit,true);document.addEventListener('change',edit,true);document.addEventListener('focusin',focus,true);
  document.addEventListener('visibilitychange',blur);window.addEventListener('blur',blur);window.addEventListener('online',check);window.addEventListener('focus',check);
  void check();const checker=setInterval(()=>void check(),30000),applicator=setInterval(apply,1000);
  return()=>{
   disposed=true;controller.abort();observer.restore();clearInterval(checker);clearInterval(applicator);
   document.removeEventListener('pointerdown',down,true);document.removeEventListener('pointerup',up,true);document.removeEventListener('pointercancel',up,true);
   document.removeEventListener('wheel',interact,true);document.removeEventListener('scroll',interact,true);
   document.removeEventListener('keydown',interact,true);document.removeEventListener('input',edit,true);document.removeEventListener('change',edit,true);document.removeEventListener('focusin',focus,true);
   document.removeEventListener('visibilitychange',blur);window.removeEventListener('blur',blur);window.removeEventListener('online',check);window.removeEventListener('focus',check);
  };
 },[]);
 return pending?<p role="status" className="mx-auto w-full max-w-7xl px-4 py-1 text-xs text-[#765E73] dark:text-[#D6C6D8]">Actualización lista · Se aplicará en una pausa, sin cambios pendientes.</p>:null;
}
