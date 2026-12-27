export type LocationStatus={located?:number;pending?:number;hasMore?:boolean;unresolvedNumbers?:number[];failed?:number;error?:string};
type Options={userId:string;getSession:()=>Promise<{user:{id:string};access_token:string}|null>;fetch:typeof fetch;visible:()=>boolean;status:(status:LocationStatus)=>void;changed:()=>void;schedule?:(fn:()=>void,delay:number)=>unknown;cancel?:(timer:unknown)=>void};
export function startDelysoftLocationReceiver(options:Options){
 const request=options.fetch.bind(globalThis),schedule=options.schedule??((fn,delay)=>setTimeout(fn,delay)),cancel=options.cancel??(timer=>clearTimeout(timer as ReturnType<typeof setTimeout>));
 const abort=new AbortController();let disposed=false,pending:Promise<boolean>|null=null,timer:unknown,wakeAgain=false;
 function cycle(force=false):Promise<boolean>{
  if(disposed)return Promise.resolve(true);if(pending)return pending;
  if(timer!==undefined)cancel(timer);
  pending=Promise.resolve().then(async()=>{
   let delay=15000;
   try{
    if(disposed||(!force&&!options.visible()))return true;
    const session=await options.getSession();if(disposed)return true;
    if(session?.user.id!==options.userId)throw new Error("La sesión del local venció.");
    const response=await request("/api/delysoft/locations",{method:"POST",headers:{Authorization:"Bearer "+session.access_token},signal:AbortSignal.any([abort.signal,AbortSignal.timeout(55000)]),cache:"no-store"});
    const result=await response.json() as LocationStatus;if(disposed)return true;
    if(!response.ok)throw new Error(result.error??"No se pudieron ubicar los pedidos.");
    options.status(result);if(result.hasMore)delay=1000;
    if(result.located)options.changed();return !result.failed;
   }catch(error){if(!disposed)options.status({error:error instanceof Error?error.message:"No se pudieron ubicar los pedidos."});return false;}
   finally{pending=null;if(!disposed){timer=schedule(()=>{void cycle();},wakeAgain?0:delay);wakeAgain=false;}}
  });return pending;
 }
 void cycle();
 return {refresh:()=>cycle(true),resume:()=>{if(options.visible()){if(pending)wakeAgain=true;else void cycle();}},dispose:()=>{disposed=true;abort.abort();if(timer!==undefined)cancel(timer);}};
}
