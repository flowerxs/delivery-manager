/** Public build identifier only: never include secrets or operational data. */
export function isAppVersion(value: unknown): value is string {
 return typeof value==='string'&&/^[a-zA-Z0-9._-]{7,160}$/.test(value)&&value!=='local';
}
export type UpdateSafety={visible:boolean;online:boolean;pendingRequests:number;lastRequestFinished:number;lastInteraction:number;pointerDown:boolean;blocked:boolean;dirty:boolean};
export function mayApplyVersionUpdate(state:UpdateSafety,now:number){
 return state.visible&&state.online&&!state.pendingRequests&&!state.pointerDown&&!state.blocked&&!state.dirty
  &&now-state.lastInteraction>=15000&&now-state.lastRequestFinished>=2000;
}
export class VersionCandidate {
 private version:string|null=null;
 private firstSeen=0;
 private lastSeen=0;
 private observations=0;
 constructor(private readonly current:string){}
 observe(value:unknown,now:number){
  if(!isAppVersion(value)||value===this.current){this.clear();return;}
  if(value!==this.version){this.version=value;this.firstSeen=now;this.observations=0;}
  this.lastSeen=now;this.observations++;
 }
 clear(){this.version=null;this.observations=0;}
 ready(now:number){return this.version&&this.observations>=2&&now-this.firstSeen>=15000&&now-this.lastSeen<=60000?this.version:null;}
}
export function isOperationalMutation(input:RequestInfo|URL,init:RequestInit|undefined,origin:string,supabaseOrigin:string){
 try{
  const request=typeof Request!=='undefined'&&input instanceof Request?input:null;
  const method=(init?.method??request?.method??'GET').toUpperCase();
  if(['GET','HEAD','OPTIONS'].includes(method))return false;
  const url=new URL(request?.url??String(input),origin);
  return (url.origin===origin&&url.pathname.startsWith('/api/'))||url.origin===supabaseOrigin;
 }catch{return false;}
}
/** Observe writes transparently, without reading credentials, request bodies or response data. */
export function observeOperationalRequests(host:{fetch:typeof fetch;location:{origin:string}},supabaseOrigin:string,now=Date.now){
 const original=host.fetch;let pending=0,lastFinished=now();
 const wrapped:typeof fetch=async(input,init)=>{
  const tracked=isOperationalMutation(input,init,host.location.origin,supabaseOrigin);
  if(tracked)pending++;
  try{return await original.call(host,input,init);}
  finally{if(tracked){pending--;lastFinished=now();}}
 };
 host.fetch=wrapped;
 return {state:()=>({pendingRequests:pending,lastRequestFinished:lastFinished}),restore:()=>{if(host.fetch===wrapped)host.fetch=original;}};
}
export const SERVICE_RESUME_KEY='ronda:resume-service-after-update';
export const VERSION_RELOAD_KEY='ronda:last-version-reload';
